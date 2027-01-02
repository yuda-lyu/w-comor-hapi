//由token取得使用者(opt.getUserIdByToken): 函數以第2引數{ userId }得知呼叫者, 取不到者不執行
//規則帳本: sgud/rule/rulebook_server.md R38
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { remoteErr, errOf, boot, settled, mkSink } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let FN = 'w-comor-hapi WComorHapiServer'
let UNKNOWN = remoteErr('can not identify user')


let closers = [] //本案之收尾函數


//start, 起伺服器, 回傳{ sink, connect(token) }, connect建立一個使用端並取得操作物件
async function start(opt) {
    getOptReader.resetWarned()
    let sink = mkSink()
    let h = await boot('external', { authenticate: () => true, funLog: sink.fn, ...opt })
    closers.push(h.stop)
    return {
        sink,
        connect: async function(token) {
            let pm = new WComorHapiClient({ url: h.url, token })
            closers.push(() => pm.close())
            return await pm
        },
    }
}


//fail, 一次呼叫之失敗值(經errOf), 未失敗者為標記
function fail(pm) {
    return pm.then((v) => ({ resolved: v }), errOf)
}


describe('api-user: opt.getUserIdByToken', function() {

    afterEach(async function() {
        for (let f of closers.splice(0).reverse()) {
            await f()
        }
    })

    it('not given: a function gets the input only; given: it also gets { userId }, a new object each time, without the token', async function() {
        let got = []
        let f = function(...args) {
            got.push(args)
        }
        for (let getUserIdByToken of [undefined, null, (token) => `id of ${token}`, async (token) => `id of ${token}`, (token) => ({ then: (r) => r(`id of ${token}`) })]) {
            got.length = 0
            let s = await start({ getUserIdByToken, funcs: { f } })
            let wo = await s.connect('tk')
            await wo.f({ a: 1 })
            await wo.f()
            let more = getUserIdByToken ? [{ userId: 'id of tk' }] : []
            assert.deepEqual(got, [[{ a: 1 }, ...more], [null, ...more]])
            assert.equal(got[0][1] === got[1][1], !getUserIdByToken)
            assert.deepEqual(s.sink.calls, [])
        }
    })

    it('given but not a function: the server does not start, with a fixed message', async function() {
        for (let v of ['SECRET', 5, true, {}, [], false, 0, '']) {
            let r = await settled(new WComorHapiServer({ port: 0, host: '127.0.0.1', authenticate: () => true, getUserIdByToken: v }))
            if (r.ok) {
                closers.push(r.v.close)
            }
            assert.equal(r.ok, false, String(v))
            assert.equal(r.e.message, 'invalid opt.getUserIdByToken: must be a function')
        }
    })

    it('it runs after authenticate and filterFuncs and before the function, once per call, never for the function list nor for a call that is refused earlier', async function() {
        let log = []
        let pass = true
        let s = await start({
            authenticate: (token) => {
                log.push(`authenticate ${token}`)
                return pass
            },
            filterFuncs: (token, names) => {
                log.push('filterFuncs')
                return names.filter((v) => v !== 'hidden')
            },
            getUserIdByToken: (...args) => {
                log.push(`getUserIdByToken ${args.join()}`)
                return 'u'
            },
            funcs: { f: () => log.push('f'), hidden: () => log.push('hidden'), bad: () => log.push('bad') },
        })
        let wo = await s.connect('tk')
        assert.deepEqual(log, ['authenticate tk', 'filterFuncs'])
        for (let i = 0; i < 2; i++) {
            log.length = 0
            await wo.f()
            assert.deepEqual(log, ['authenticate tk', 'filterFuncs', 'getUserIdByToken tk', 'f'])
        }
        log.length = 0
        pass = false
        assert.deepEqual(await fail(wo.f()), remoteErr('can not authenticate token'))
        assert.deepEqual(log, ['authenticate tk'])
        assert.equal(wo.hidden, undefined)
    })

    it('any other result, an exception, a rejection or no result in time: the function does not run, the call fails with a fixed message, one record is left', async function() {
        let SECRET = 'SECRET-user-text'
        let what = 'getUserIdByToken (result is not a non-empty string)'
        let rows = [
            ...[undefined, null, '', 0, 7, true, false, {}, { userId: 'u' }, ['u'], Object('u'), 1n].map((v) => [() => v, what, 'Error']),
            [async () => '', what, 'Error'],
            [() => {
                throw new TypeError(SECRET)
            }, 'getUserIdByToken', 'TypeError'],
            [() => Promise.reject(new RangeError(SECRET)), 'getUserIdByToken', 'RangeError'],
            [() => ({
                then: (resolve, reject) => reject(new RangeError(SECRET)),
            }), 'getUserIdByToken', 'RangeError'],
            [() => new Promise(() => {}), 'getUserIdByToken (timeout)', null],
        ]
        let now = null
        let runs = 0
        let s = await start({ checkTimeoutMs: 60, getUserIdByToken: () => now(), funcs: { f: () => ++runs } })
        let wo = await s.connect('SECRET-token')
        for (let [fn, label, errType] of rows) {
            now = fn
            s.sink.calls.length = 0
            assert.deepEqual(await fail(wo.f({ userId: 'u' })), UNKNOWN, label)
            assert.equal(s.sink.calls.length, 1)
            let [msg, info] = s.sink.calls[0]
            assert.equal(msg, `[${FN}] ${label} failed`)
            assert.equal(info.reason, 'getUserIdByToken')
            if (errType !== null) {
                assert.equal(info.errType, errType)
            }
            assert.equal(JSON.stringify([msg, info]).includes('SECRET'), false)
        }
        assert.equal(runs, 0)

        //其後取得到者照常
        now = () => 'u'
        assert.equal(await wo.f(), 1)
    })

    it('a userId, or a second argument, that the client puts in its input changes nothing', async function() {
        let s = await start({ getUserIdByToken: (token) => `id of ${token}`, funcs: { who: (input, ctx) => [input, ctx] } })
        let wo = await s.connect('a')
        assert.deepEqual(await wo.who({ userId: 'id of b', token: 'b' }, { userId: 'id of b' }), [{ userId: 'id of b', token: 'b' }, { userId: 'id of a' }])
    })

    it('two clients that call at the same time each get their own userId', async function() {
        let waits = []
        let s = await start({
            getUserIdByToken: async (token) => {
                await new Promise((resolve) => setTimeout(resolve, token === 'a' ? 20 : 1)) //先到者後完成
                return `id of ${token}`
            },
            funcs: {
                who: (input, ctx) => new Promise((resolve) => {
                    waits.push(() => resolve([input, ctx.userId]))
                    if (waits.length === 4) { //全部執行中才一併完成
                        waits.forEach((f) => f())
                    }
                }),
            },
        })
        let [a, b] = [await s.connect('a'), await s.connect('b')]
        assert.deepEqual(await Promise.all([a.who(1), b.who(2), a.who(3), b.who(4)]), [[1, 'id of a'], [2, 'id of b'], [3, 'id of a'], [4, 'id of b']])
    })

    it('without opt.authenticate it works too, and the hint about it is still printed', async function() {
        let s = await start({ authenticate: undefined, getUserIdByToken: (token) => `id of ${token}`, funcs: { who: (input, ctx) => ctx.userId } })
        assert.equal(await (await s.connect('x')).who(), 'id of x')
        assert.deepEqual(s.sink.infos, [{ fn: FN, reason: 'noAuthenticate' }])
    })

})
