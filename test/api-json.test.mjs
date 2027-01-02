//輸入與結果依JSON.stringify之規則傳輸(README〈輸入與結果之傳輸〉之表)
//規則帳本: sgud/rule/rulebook.md R13、R18
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { remoteErr, boot } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let closers = [] //本案之收尾函數


//start, 起伺服器: connect()建立一個使用端並取得操作物件
async function start(opt) {
    getOptReader.resetWarned()
    let h = await boot('external', { authenticate: () => true, ...opt })
    closers.push(h.stop)
    return {
        connect: async function() {
            let pm = new WComorHapiClient({ url: h.url, token: 'ok' })
            closers.push(() => pm.close())
            return await pm
        },
    }
}


//ROWS, [說明, 給出之值, 收到之值], 給出之值皆包於物件或陣列之內, 最外層者另列於各組
class Any {}
let ROWS = [
    ['members that are undefined, functions, classes or symbols', { a: undefined, b: () => 1, c: Any, d: Symbol('s'), e: 1 }, { e: 1 }],
    ['undefined, functions, classes and symbols in an array', [undefined, () => 1, Any, Symbol('s'), 1], [null, null, null, null, 1]],
    ['NaN and the infinities', [NaN, Infinity, -Infinity], [null, null, null]],
    ['negative zero', [-0], [0]],
    ['dates', [new Date(1), new Date(NaN)], ['1970-01-01T00:00:00.001Z', null]],
    ['Map, Set, RegExp and Error', [new Map([[1, 2]]), new Set([1]), /a/, new Error('m')], [{}, {}, {}, {}]],
    ['objects with toJSON', [{ v: 1, toJSON: () => ({ w: 2 }) }], [{ w: 2 }]],
    ['ordinary values', { a: ['', 'é中𠮷', 0, 1.5, true, false, null, {}, []] }, { a: ['', 'é中𠮷', 0, 1.5, true, false, null, {}, []] }],
]


//genBads, 整個值無法表示者
function genBads() {
    let loop = {}
    loop.a = loop
    return [() => 1, Any, Symbol('s'), { toJSON: () => undefined }, 1n, { a: [1n] }, loop, {
        toJSON: () => {
            throw new Error('x')
        },
    }]
}


describe('api-json: what a value becomes when it is sent as an input or as a result', function() {

    afterEach(async function() {
        for (let f of closers.splice(0).reverse()) {
            await f()
        }
    })

    //boot2, 起伺服器並連線: echo記下所收到之輸入並原樣回傳, make回傳預先放妥之值
    async function boot2() {
        let seen = []
        let box = { v: null }
        let s = await start({
            funcs: {
                echo: (v) => {
                    seen.push(v)
                    return v
                },
                make: () => box.v,
            },
        })
        return { wo: await s.connect(), seen, box }
    }

    for (let [name, v, want] of ROWS) {
        it(`as an input and as a result: ${name}`, async function() {
            let { wo, seen, box } = await boot2()
            assert.deepEqual(await wo.echo(v), want)
            assert.deepEqual(seen, [want])
            box.v = v
            assert.deepEqual(await wo.make(null), want)

            //陣列之各元素單獨作為整個輸入與整個結果, 函數、類別、Symbol與undefined除外(見下案)
            for (let i = 0; Array.isArray(v) && i < v.length; i++) {
                if (v[i] === undefined || typeof v[i] === 'function' || typeof v[i] === 'symbol') {
                    continue
                }
                assert.deepEqual(await wo.echo(v[i]), want[i])
                assert.deepEqual(seen.at(-1), want[i])
                box.v = v[i]
                assert.deepEqual(await wo.make(null), want[i])
            }
        })
    }

    it('a value that can not be sent at all: as an input nothing is sent and the function does not run; as a result the call fails', async function() {
        let { wo, seen, box } = await boot2()
        for (let v of genBads()) {
            await assert.rejects(wo.echo(v), { code: 'W_COMOR_INVALID_INPUT', message: 'can not serialize input' })
            box.v = v
            await assert.rejects(wo.make(null), remoteErr('can not serialize output'))
        }
        assert.deepEqual(seen, [])
        assert.equal(await wo.echo('after'), 'after')
    })

    it('a key named __proto__ in an input, at any level, is an ordinary own key: it arrives, comes back, and changes no prototype', async function() {
        let { wo, seen } = await boot2()
        for (let text of ['{"__proto__":{"x":1},"a":1}', '{"b":[{"__proto__":null}]}']) {
            assert.equal(JSON.stringify(await wo.echo(JSON.parse(text))), text)
            assert.equal(JSON.stringify(seen.at(-1)), text)
        }
        assert.deepEqual(Object.keys(seen[0]), ['__proto__', 'a'])
        assert.equal(Object.getPrototypeOf(seen[0]), Object.prototype)
        assert.equal(Object.getPrototypeOf(seen[1].b[0]), Object.prototype)
        assert.equal({}.x, undefined)
        assert.equal(seen.length, 2)
    })

})
