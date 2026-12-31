//伺服器端之opt.funcs: 名單與函數本體於建立時一次取妥, 其後之增刪改不影響已建立之服務; 名單與opt.filterFuncs結果之交集
//規則帳本: sgud/rule/rulebook_server.md R33
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { boot, post } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let closers = [] //本案之收尾函數


//start, 起伺服器: connect()建立一個使用端並取得操作物件, list()直接要求名單而取得回覆內之原樣陣列, call(名稱)直接呼叫而取得整則回覆
async function start(opt) {
    getOptReader.resetWarned()
    let h = await boot('external', { authenticate: () => true, ...opt })
    closers.push(h.stop)
    let call = async (func) => (await post(h.url, { token: 'ok', func, input: null })).body
    return {
        connect: async function() {
            let pm = new WComorHapiClient({ url: h.url, token: 'ok' })
            closers.push(() => pm.close())
            return await pm
        },
        list: async () => (await call('getFuncs')).output.funcs,
        call,
    }
}


describe('api-funcs: the functions of the server are taken once, when it is created', function() {

    afterEach(async function() {
        for (let f of closers.splice(0).reverse()) {
            await f()
        }
    })

    it('adding, removing and replacing members of opt.funcs later changes neither the list nor what runs, for connected and for new clients', async function() {
        let funcs = { a: () => 'a1', b: () => 'b1', c: () => 'c1', n: 1 }
        let s = await start({ funcs })
        let wo = await s.connect()
        let runs = async (o) => [Object.keys(o), await o.a(), await o.b(), await o.c()]
        let want = [['a', 'b', 'c'], 'a1', 'b1', 'c1']
        assert.deepEqual(await runs(wo), want)

        funcs.a = () => 'a2'
        delete funcs.b
        funcs.c = 'not a function'
        funcs.n = () => 'n2'
        funcs.d = () => 'd2'
        assert.deepEqual(await runs(wo), want)
        assert.deepEqual(await s.list(), ['a', 'b', 'c'])
        assert.deepEqual(await runs(await s.connect()), want)
    })

    it('a member that is an accessor is read once, not once per call', async function() {
        let reads = 0
        let funcs = {
            get f() {
                reads++
                let n = reads
                return () => n
            },
        }
        let s = await start({ funcs })
        let n = reads
        let wo = await s.connect()
        assert.deepEqual([await wo.f(), await wo.f(), await wo.f()], [n, n, n])
        assert.deepEqual([n, reads], [1, 1])
    })

    it('inside a function, `this` is a shallow copy of opt.funcs taken when the server is created: other members are readable, what a function writes on it is kept, later changes of opt.funcs are not seen', async function() {
        let that = null
        let funcs = {
            v: 'v1',
            get: function(k) {
                that = this
                return this[k]
            },
            put: function({ k, v }) {
                this[k] = v
            },
            other: () => 'other',
            viaThis: function() {
                return this.other()
            },
            swap: function() {
                this.other = () => 'swapped'
            },
        }
        let s = await start({ funcs })
        let wo = await s.connect()
        assert.equal(await wo.get('v'), 'v1')
        assert.equal(await wo.viaThis(), 'other')
        assert.equal(that === funcs, false)

        //函數寫入this者, 其後之呼叫看得到
        await wo.put({ k: 'w', v: 'w1' })
        assert.equal(await wo.get('w'), 'w1')
        assert.equal(funcs.w, undefined)

        //其後於opt.funcs之改動
        funcs.v = 'v2'
        assert.equal(await wo.get('v'), 'v1')

        //函數換掉this之函數成員者: 經this呼叫者為換過之函數, 使用者端所呼叫者仍為建立時之函數
        await wo.swap()
        assert.equal(await wo.viaThis(), 'swapped')
        assert.equal(await wo.other(), 'other')
    })

    it('a function whose name is empty can not be called, and is left out of a filtered list; the others work', async function() {
        let n = 0
        let funcs = {
            '': () => {
                n++
            },
            'a': () => 'a1',
        }
        for (let filterFuncs of [undefined, () => ['', 'a']]) {
            let s = await start({ funcs, filterFuncs })
            assert.deepEqual(await s.call(''), { output: { err: 'can not find function' }, reject: true })
            assert.equal((await s.call('a')).output, 'a1')
            assert.equal(n, 0)
            if (filterFuncs) {
                assert.deepEqual(await s.list(), ['a'])
            }
        }
    })

    it('the list of a token is the result of opt.filterFuncs restricted to the available functions: order and repeated names are kept, everything else is left out', async function() {
        let given = null
        let result = ['c', 'x', 'a', 'c', 'getFuncs', 'toString', '__proto__', 'n', 'a']
        let s = await start({
            funcs: { a: () => 'a', b: () => 'b', c: () => 'c', n: 1 },
            filterFuncs: (token, funcs) => {
                given = funcs
                return result
            },
        })
        assert.deepEqual(await s.list(), ['c', 'a', 'c', 'a'])
        assert.deepEqual(given, ['a', 'b', 'c'])
        assert.deepEqual(Object.keys(await s.connect()).sort(), ['a', 'c'])
    })

    it('300 random results of opt.filterFuncs give the same list as picking them one by one with includes', async function() {
        let names = ['a', 'b', 'c', 'g.a', 'g.b', '中', ' ', '0', '10', 'constructor']
        let odds = ['x', '', 'getFuncs', 'A', ' a', null, undefined, NaN, 0, 10, true, [], ['a'], {}, Object('a'), 'hasOwnProperty']
        let seed = 20270101
        let rnd = (n) => {
            seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
            return Math.floor(seed / 4294967296 * n)
        }
        let all = [...names, ...names, ...odds]
        let result = null
        let s = await start({ funcs: Object.fromEntries(names.map((n) => [n, () => n])), filterFuncs: () => result })
        let kinds = new Set()
        for (let i = 0; i < 300; i++) {
            result = Array.from({ length: rnd(16) }, () => all[rnd(all.length)])
            let want = result.filter((n) => names.includes(n))
            assert.deepEqual(await s.list(), want, JSON.stringify(result))
            kinds.add(want.length === 0 ? 'empty' : new Set(want).size < want.length ? 'repeated' : 'plain')
        }
        assert.equal(kinds.size, 3) //三種皆有
    })

})
