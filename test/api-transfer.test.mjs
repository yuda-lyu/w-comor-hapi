import assert from 'node:assert/strict'
import axios from 'axios'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import { remoteErr, errOf, settled, startHost, withBoot, post, fakeHapiServer, mkSink, mockWarn } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//本檔驗輸入與結果之傳輸、保留名稱、讀不到之opt.funcs、過濾結果之取用, 皆為真實HTTP請求(127.0.0.1, port 0)或Hapi.server替身(不綁埠)
//規則帳本: sgud/rule/rulebook.md
useNetGuard()


let MODES = ['external', 'standalone']
let FN = 'w-comor-hapi WComorHapiServer'
let RESERVED = `[${FN}] opt.funcs.getFuncs is ignored, getFuncs is a reserved name`
let RESERVED_INFO = { fn: FN, reason: 'reservedName' }
let MSG_FUNCS = 'invalid opt.funcs: must be a readable object'
let SER = { err: 'can not serialize output' }
let NOTFOUND = '{"output":{"err":"can not find function"},"reject":true}'


//raw, 不經本套件使用者端之請求, 回傳回覆之本文
async function raw(url, func, input = null) {
    let r = await post(url, { token: 'tk', func, input })
    assert.equal(r.status, 200)
    return r.text
}


//names, 伺服器所給之名單
async function names(url) {
    return JSON.parse(await raw(url, 'getFuncs')).output.funcs
}


//genToJSON, 帶toJSON之物件與其執行次數: fn收到該次之鍵名與次序(1起)
function genToJSON(fn) {
    let r = { n: 0, v: null }
    r.v = {
        toJSON(k) {
            r.n += 1
            return fn(k, r.n)
        },
    }
    return r
}


describe('transfer of input and output, reserved name, opt.funcs and filterFuncs', function() {

    let clients = []
    let adapter0
    let posts //使用者端送出之各次請求所呼叫之函數名稱

    beforeEach(function() {
        adapter0 = axios.defaults.adapter
        posts = []
        axios.defaults.adapter = function(config) {
            posts.push(JSON.parse(config.data).func)
            return axios.getAdapter('http', config)(config)
        }
    })

    afterEach(async function() {
        axios.defaults.adapter = adapter0
        for (let pm of clients.splice(0)) {
            await pm.close()
        }
    })

    //client, 建立使用者端, 不自動關閉者由afterEach關閉
    function client(url) {
        let pm = new WComorHapiClient({ url, token: 'tk' })
        clients.push(pm)
        return pm
    }

    //assertCallErr, 一次呼叫(settled之結果)須以指定之code與訊息被拒絕
    function assertCallErr(r, code, message) {
        assert.equal(r.ok, false)
        assert.ok(r.e instanceof Error)
        assert.deepEqual([r.e.code, r.e.message], [code, message])
    }

    describe('the output of a function is serialized exactly once; one that can not be sent fails with a fixed message', function() {

        //列: [案名, toJSON, 使用者端所得(null為失敗)]
        let rows = [
            ['depends on the key: a value when serialized alone, undefined inside a reply', (k) => (k === '' ? 'preview' : undefined), null],
            ['differs each time', (k, n) => `v${n}`, { v: 'v1' }],
            ['gives a value the first time only', (k, n) => (n === 1 ? 'v1' : undefined), { v: 'v1' }],
            ['gives undefined the first time only', (k, n) => (n === 1 ? undefined : 'v2'), null],
            ['always gives undefined', () => undefined, null],
            ['gives a function', () => () => 1, null],
            ['gives null', () => null, { v: null }],
            ['throws', () => {
                throw new Error('toJSON')
            }, null],
        ]
        for (let [name, fn, want] of rows) {
            it(`toJSON ${name}: ${want === null ? 'fails' : `gives ${JSON.stringify(want.v)}`}, toJSON runs once per reply`, async function() {
                let made = []
                let funcs = {
                    f: () => {
                        let r = genToJSON(fn)
                        made.push(r)
                        return r.v
                    },
                }
                await withBoot('external', { authenticate: () => true, funcs }, async function(url) {
                    assert.deepEqual(JSON.parse(await raw(url, 'f')), want === null ? { output: SER, reject: true } : { output: want.v })
                    let r = await settled((await client(url)).f())
                    if (want === null) {
                        assert.deepEqual([r.ok, errOf(r.e)], [false, remoteErr(SER.err)])
                    }
                    else {
                        assert.deepEqual(r, { ok: true, v: want.v })
                    }
                    assert.deepEqual(made.map((v) => v.n), [1, 1])
                })
            })
        }

        it('a function, a class, a symbol and a bigint fail with the fixed message; a later call works, and undefined stays undefined', async function() {
            let get = null
            await withBoot('external', { authenticate: () => true, funcs: { f: () => get(), ok: () => undefined } }, async function(url) {
                let wo = await client(url)
                for (let f of [() => () => 1, () => class {}, () => Symbol('a'), () => 10n]) {
                    get = f
                    assertCallErr(await settled(wo.f()), 'W_COMOR_REMOTE_ERROR', SER.err)
                    assert.deepEqual(await settled(wo.ok()), { ok: true, v: undefined })
                }
                assert.equal(await raw(url, 'ok'), '{}')
            })
        })

    })

    describe('input that disappears when serialized is not sent', function() {

        it('six kinds: rejected with W_COMOR_INVALID_INPUT, no request, the function never runs, a later call works', async function() {
            let gone = [
                () => () => 1,
                () => class {},
                () => Symbol('a'),
                () => ({ toJSON: () => undefined }),
                () => ({ toJSON: () => () => 1 }),
                () => ({ toJSON: (k) => (k === '' ? 'preview' : undefined) }),
            ]
            let got = []
            await withBoot('external', { authenticate: () => true, funcs: { f: (...args) => got.push(args) } }, async function(url) {
                let wo = await client(url)
                for (let get of gone) {
                    assertCallErr(await settled(wo.f(get())), 'W_COMOR_INVALID_INPUT', 'can not serialize input')
                }
                assert.deepEqual(posts, ['getFuncs'])
                assert.equal(await wo.f('ok'), 1)
                assert.deepEqual(got, [['ok']])
            })
        })

        it('toJSON runs exactly once, and what it gave is what is sent', async function() {
            await withBoot('external', { authenticate: () => true, funcs: { f: (v) => v } }, async function(url) {
                let wo = await client(url)
                let r = genToJSON((k, n) => `v${n}`)
                assert.equal(await wo.f(r.v), 'v1')
                assert.equal(r.n, 1)
            })
        })

        it('in contrast: undefined, nothing, null and a toJSON that gives null are sent as null; what disappears inside follows the rules of JSON', async function() {
            let got = []
            let funcs = {
                f: (...args) => {
                    got.push(args)
                    return 1
                },
            }
            await withBoot('external', { authenticate: () => true, funcs }, async function(url) {
                let wo = await client(url)
                for (let args of [[undefined], [], [null], [{ toJSON: () => null }], [{ a: undefined, b: () => 1 }], [[undefined, () => 1]]]) {
                    assert.equal(await wo.f(...args), 1)
                }
                assert.deepEqual(got, [[null], [null], [null], [null], [{}], [[null, null]]])
            })
        })

        it('close() called by the toJSON of the input: rejected with W_COMOR_CLOSED whatever it gives, no request, the function never runs', async function() {
            let n = 0
            await withBoot('external', { authenticate: () => true, funcs: { f: () => ++n } }, async function(url) {
                for (let v of ['value', undefined]) {
                    posts.length = 0
                    let pm = client(url)
                    let wo = await pm
                    let r = await settled(wo.f({
                        toJSON: () => {
                            pm.close()
                            return v
                        },
                    }))
                    assertCallErr(r, 'W_COMOR_CLOSED', 'client is closed, can not call: f')
                    assert.deepEqual(posts, ['getFuncs'])
                }
                assert.equal(n, 0)
            })
        })

    })

    for (let mode of MODES) {

        describe(`WComorHapiServer(${mode}) getFuncs is a reserved name`, function() {

            for (let debug of [undefined, true]) {
                it(`opt.funcs has getFuncs (debug ${debug}): one hint at start; not listed, not given to filterFuncs, can not be added by it, never runs; the rest works`, async function() {
                    let called = 0
                    let given = []
                    let sink = mkSink()
                    let opt = {
                        debug,
                        authenticate: () => true,
                        funcs: { getFuncs: () => ++called, f: () => 'ok' },
                        filterFuncs: (token, funcs) => {
                            given.push(funcs)
                            return ['getFuncs', ...funcs]
                        },
                        funLog: sink.fn,
                    }
                    await withBoot(mode, opt, async function(url) {
                        assert.deepEqual(sink.calls, [[RESERVED, RESERVED_INFO]])
                        assert.equal(await raw(url, 'getFuncs'), '{"output":{"sys":"sys","funcs":["f"]}}')
                        let wo = await client(url)
                        assert.deepEqual(Object.keys(wo), ['f'])
                        assert.equal(await wo.f(), 'ok')
                        assert.deepEqual(given, [['f'], ['f'], ['f']])
                        assert.equal(called, 0)
                        assert.equal(sink.calls.length, 1)
                    })
                })
            }

            it('only getFuncs: the list is empty; no such name, a value that is not a function, or a name that only contains it: no hint', async function() {
                let rows = [
                    [{ getFuncs: () => 1 }, [], [RESERVED]],
                    [{ f: () => 1 }, ['f'], []],
                    [{ getFuncs: 5, f: () => 1 }, ['f'], []],
                    [{ 'a.getFuncs': () => 1, 'getFuncs.a': () => 1 }, ['a.getFuncs', 'getFuncs.a'], []],
                    [undefined, [], []],
                ]
                for (let [funcs, want, msgs] of rows) {
                    let sink = mkSink()
                    await withBoot(mode, { authenticate: () => true, funcs, funLog: sink.fn }, async function(url) {
                        assert.deepEqual(await names(url), want)
                        assert.deepEqual(sink.msgs, msgs)
                    })
                }
            })

            it('without funLog the hint goes to console.warn, once', async function() {
                let warn = mockWarn()
                try {
                    await withBoot(mode, { authenticate: () => true, funcs: { getFuncs: () => 1 }, funLog: undefined }, () => {})
                }
                finally {
                    warn.restore()
                }
                assert.deepEqual(warn.calls, [[RESERVED, RESERVED_INFO]])
            })

        })

    }

    describe('WComorHapiServer reserved name hint and opt.funcs that can not be read', function() {

        it('the hint comes after the one for no verification, before listening and before mounting on an external server; invalid opt gives none', async function() {
            let fk = fakeHapiServer()
            try {
                let seen = []
                let funcs = { getFuncs: () => 1 }
                await new WComorHapiServer({ funcs, funLog: (msg, info) => seen.push([info.reason, fk.servers[0].started]) })
                assert.deepEqual(seen, [['noAuthenticate', false], ['reservedName', false]])

                let mounted = []
                let logs = []
                await new WComorHapiServer({ funcs, serverHapi: { route: (r) => mounted.push(r.path), ext: () => {} }, funLog: (msg, info) => logs.push([info.reason, mounted.length]) })
                assert.deepEqual(logs, [['noAuthenticate', 0], ['reservedName', 0]])
                assert.deepEqual(mounted, ['/api'])

                let sink = mkSink()
                for (let bad of [{ port: 'x' }, { routes: [{ method: 'GET', path: '/a' }] }]) {
                    assert.equal((await settled(new WComorHapiServer({ ...bad, funcs, funLog: sink.fn }))).ok, false)
                }
                assert.deepEqual(sink.calls, [])
            }
            finally {
                fk.restore()
            }
        })

        it('a revoked proxy, a proxy that throws on its prototype or keys, and an accessor that throws: refused, no server is created or mounted, no hint', async function() {
            let boom = () => {
                throw new Error('SECRET-text')
            }
            let revoked = Proxy.revocable({}, {})
            revoked.revoke()
            let rows = [
                () => ({ funcs: revoked.proxy }),
                () => ({ funcs: new Proxy({}, { getPrototypeOf: boom }) }),
                () => ({ funcs: new Proxy({}, { ownKeys: boom }) }),
                () => Object.defineProperty({}, 'funcs', { enumerable: true, get: boom }),
            ]
            for (let i = 0; i < rows.length; i++) {
                let sink = mkSink()
                let mounted = []
                let fk = fakeHapiServer()
                try {
                    for (let o of [{}, { serverHapi: { route: (r) => mounted.push(r), ext: () => {} } }]) {
                        let r = await settled(new WComorHapiServer(Object.assign(rows[i](), o, { funLog: sink.fn })))
                        assert.deepEqual([r.ok, r.e && r.e.message], [false, MSG_FUNCS], `row ${i}`)
                    }
                }
                finally {
                    fk.restore()
                }
                assert.deepEqual([fk.servers.length, mounted, sink.calls], [0, [], []], `row ${i}`)
            }
        })

        it('in contrast: what can be read but is not a plain object means not given, with one warning when opt.debug is true; a readable proxy is used', async function() {
            let f = () => 1
            for (let funcs of [[f], new (class {
                f = f
            })(), new Map([['f', f]]), f, 5, 'x', true, new Proxy([f], {})]) {
                getOptReader.resetWarned()
                let sink = mkSink()
                await withBoot('external', { authenticate: () => true, funcs, debug: true, funLog: sink.fn }, async function(url) {
                    assert.deepEqual(await names(url), [])
                    assert.deepEqual(sink.msgs, [`[${FN}] invalid opt.funcs: must be a plain object, using default none`])
                })
            }
            await withBoot('external', { authenticate: () => true, funcs: new Proxy({ f: () => 'ok' }, {}) }, async function(url) {
                assert.equal(await raw(url, 'f'), '{"output":"ok"}')
            })
        })

    })

    describe('an array given by filterFuncs: only its elements are used, never its own methods', function() {

        class Mine extends Array {
            filter() {
                return ['f', 'g']
            }
        }
        let rows = [
            ['without a filter method', () => Object.assign(['f'], { filter: undefined })],
            ['whose prototype is null', () => Object.setPrototypeOf(['f'], null)],
            ['whose filter method was replaced', () => Object.assign(['f'], { filter: () => ['f', 'g'] })],
            ['of a subclass with its own filter method', () => Mine.from(['f'])],
            ['with other elements and an empty slot', () => ['ghost', 1, null, undefined, {}, , 'f']], // eslint-disable-line no-sparse-arrays
        ]
        for (let [name, filterFuncs] of rows) {
            it(`${name}: the list holds the usable ones, one that is not listed can not be called, nothing is reported`, async function() {
                let sink = mkSink()
                let called = 0
                await withBoot('external', { authenticate: () => true, filterFuncs, funcs: { f: () => 'ok', g: () => ++called }, funLog: sink.fn }, async function(url) {
                    assert.deepEqual(await names(url), ['f'])
                    assert.equal(await raw(url, 'f'), '{"output":"ok"}')
                    assert.equal(await raw(url, 'g'), NOTFOUND)
                    assert.deepEqual([called, sink.calls], [0, []])
                })
            })
        }

    })

    describe('requests at the edge', function() {

        it('the body null is not a JSON object: HTTP 400 with the fixed reply, on the api and nothing is reported', async function() {
            let sink = mkSink()
            let h = await startHost(async function(server) {
                await new WComorHapiServer({ serverHapi: server, authenticate: () => true, funcs: { f: () => 1 }, funLog: sink.fn })
            })
            try {
                for (let headers of [{ 'content-type': 'application/json' }, {}]) {
                    let r = await fetch(h.url, { method: 'POST', headers, body: headers['content-type'] ? 'null' : new TextEncoder().encode('null') })
                    assert.deepEqual([r.status, await r.text()], [400, '{"output":{"err":"invalid request: must be a JSON object"},"reject":true}'])
                }
                assert.deepEqual(sink.calls, [])
            }
            finally {
                await h.stop()
            }
        })

    })

})
