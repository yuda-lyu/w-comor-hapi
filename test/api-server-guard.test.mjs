import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import { mock } from 'node:test'
import Hapi from '@hapi/hapi'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import { DENY, tick, until, startHost, withBoot, send, bearer, openReq, collectUnhandled, mkSink } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'
import { askNoPath } from './tools/noPathHelper.mjs'


//本檔驗伺服端對每個請求之把關: 驗證之判定與時機、token之標頭、本體之上限與時限、回覆之形狀
//皆為真實HTTP請求(127.0.0.1, port 0); 同一案內各格共用一個伺服器, 以可變之行為切換
useNetGuard()


let MODES = ['external', 'standalone']
let FN = 'w-comor-hapi WComorHapiServer'
let NOTFOUND = '{"output":{"err":"can not find function"},"reject":true}'
let INVALID = '{"output":{"err":"invalid request: must be a JSON object"},"reject":true}'
let JSON_TYPE = 'application/json; charset=utf-8'


//json, 送出JSON本文(字串者原樣送出)
function json(u, token, data, headers = {}) {
    let body = typeof data === 'string' ? data : JSON.stringify(data)
    return send(u, { headers: { 'content-type': 'application/json', ...bearer(token), ...headers }, body })
}


//deep, n層之JSON陣列文字
function deep(n = 5000) {
    return '['.repeat(n) + ']'.repeat(n)
}


//label
function label(what) {
    return `[${FN}] ${what} failed`
}


//tickReal, 讓出事件迴圈n次, 供否定斷言之前讓網路事件送達
async function settle(n = 30) {
    for (let i = 0; i < n; i++) {
        await tick()
    }
}


//revoked
function revoked() {
    let { proxy, revoke } = Proxy.revocable({}, {})
    revoke()
    return proxy
}


//AUTHS, authenticate之結果15種: [標題, 產生結果之函數, 是否通過, 紀錄之標籤, 第2引數之errType, 第3引數之訊息]
let BOOL = ['authenticate (result is not a boolean)', 'Error', 'invalid authenticate result: must be true or false']
let AUTHS = [
    ['true', () => true, true],
    ['false', () => false, false],
    ['undefined', () => undefined, false, ...BOOL],
    ['null', () => null, false, ...BOOL],
    ['0', () => 0, false, ...BOOL],
    ['empty string', () => '', false, ...BOOL],
    ['1', () => 1, false, ...BOOL],
    ['"true"', () => 'true', false, ...BOOL],
    ['"false"', () => 'false', false, ...BOOL],
    ['{}', () => ({}), false, ...BOOL],
    ['{ err }', () => ({ err: 'no' }), false, ...BOOL],
    ['[]', () => [], false, ...BOOL],
    ['Object(true)', () => Object(true), false, ...BOOL],
    ['throw', () => {
        throw new TypeError('SECRET-auth')
    }, false, 'authenticate', 'TypeError', 'SECRET-auth'],
    ['reject', () => Promise.reject(new RangeError('SECRET-auth')), false, 'authenticate', 'RangeError', 'SECRET-auth'],
]


for (let mode of MODES) {

    describe(`WComorHapiServer(${mode}) request guard`, function() {

        describe('authenticate passes only on exactly true', function() {

            it(`${AUTHS.length} results x {direct, Promise} x {getFuncs, call}: only true passes, anything else is 401 with one fixed reply and at most one report`, async function() {
                let ret = null
                let calls = 0
                let sink = mkSink()
                let opt = {
                    authenticate: () => ret(),
                    funLog: sink.fn,
                    funcs: { ok: () => ++calls },
                }
                await withBoot(mode, opt, async function(u) {
                    let { unhandled } = await collectUnhandled(async function() {
                        for (let [title, f, pass, what, errType, message] of AUTHS) {
                            for (let kind of ['direct', 'Promise']) {
                                ret = kind === 'direct' ? f : async () => f()
                                for (let func of ['getFuncs', 'ok']) {
                                    let at = `${title} | ${kind} | ${func}`
                                    calls = 0
                                    sink.calls.length = 0
                                    let r = await json(u, 'tk', { func })
                                    assert.equal(r.status, pass ? 200 : 401, at)
                                    assert.equal(r.headers.get('content-type'), JSON_TYPE, at)
                                    let want = func === 'ok' ? '{"output":1}' : '{"output":{"sys":"sys","funcs":["ok"]}}'
                                    assert.equal(r.text, pass ? want : DENY, at)
                                    assert.equal(calls, pass && func === 'ok' ? 1 : 0, at)
                                    if (what === undefined) {
                                        assert.deepEqual(sink.calls, [], at)
                                    }
                                    else {
                                        assert.equal(sink.calls.length, 1, at)
                                        assert.deepEqual(sink.calls[0].slice(0, 2), [label(what), { fn: FN, reason: 'authenticate', errType }], at)
                                        assert.equal(sink.calls[0][2].message, message, at)
                                    }
                                }
                            }
                        }
                    })
                    assert.deepEqual(unhandled, [])
                })
            })

            it('rejecting with any kind of value is still answered and reported once', async function() {
                let bad = [
                    [undefined, 'undefined', undefined],
                    [revoked(), 'Proxy', '[Proxy]'],
                    [Object.defineProperty({}, 'code', {
                        enumerable: true,
                        get() {
                            throw new Error('getter boom')
                        },
                    }), 'object'],
                    [{ reason: 'cancelled' }, 'string', ''],
                ]
                let reason
                let sink = mkSink()
                let opt = { authenticate: () => Promise.reject(reason), funLog: sink.fn, funcs: { ok: () => 1 } }
                await withBoot(mode, opt, async function(u) {
                    for (let i = 0; i < bad.length; i++) {
                        reason = bad[i][0]
                        sink.calls.length = 0
                        let r = await json(u, 'tk', { func: 'ok' })
                        assert.equal(r.status, 401, `value ${i}`)
                        assert.equal(r.text, DENY, `value ${i}`)
                        assert.equal(sink.calls.length, 1, `value ${i}`)
                        assert.deepEqual(sink.calls[0].slice(0, 2), [label('authenticate'), { fn: FN, reason: 'authenticate', errType: bad[i][1] }], `value ${i}`)
                        if (bad[i].length > 2) {
                            assert.equal(sink.calls[0][2], bad[i][2], `value ${i}`)
                        }
                    }
                })
            })

            it('authenticate that does not finish within checkTimeoutMs is a failure; a late result or rejection is dropped', async function() {
                let late = null //逾時後才落定者之通知
                let kinds = {
                    'never': () => new Promise(() => {}),
                    'late true': () => new Promise((resolve) => {
                        setTimeout(() => {
                            resolve(true)
                            late()
                        }, 200)
                    }),
                    'late reject': () => new Promise((resolve, reject) => {
                        setTimeout(() => {
                            reject(new Error('late boom'))
                            late()
                        }, 200)
                    }),
                }
                let kind = ''
                let calls = 0
                let sink = mkSink()
                let opt = { authenticate: () => kinds[kind](), checkTimeoutMs: 100, funLog: sink.fn, funcs: { ok: () => ++calls } }
                await withBoot(mode, opt, async function(u) {
                    for (kind of Object.keys(kinds)) {
                        sink.calls.length = 0
                        let { result, unhandled } = await collectUnhandled(async function() {
                            let pm = kind === 'never'
                                ? null
                                : new Promise((resolve) => {
                                    late = resolve
                                })
                            let r = await json(u, 'tk', { func: 'ok' })
                            await pm
                            return r
                        })
                        assert.deepEqual(unhandled, [], kind)
                        assert.equal(result.status, 401, kind)
                        assert.equal(result.text, DENY, kind)
                        assert.equal(calls, 0, kind)
                        assert.equal(sink.calls.length, 1, kind)
                        assert.deepEqual(sink.calls[0].slice(0, 2), [label('authenticate (timeout)'), { fn: FN, reason: 'authenticate', errType: 'Error', errCode: 'TIMEOUT' }], kind)
                        assert.equal(sink.calls[0][2].message, 'timeout[100ms]', kind)
                    }
                })
            })

        })

        describe('the token comes from the Authorization header', function() {

            //[標題, 標頭值(null為不給), authenticate收到之token(null為不呼叫)]
            let rows = [
                ['encoded text', 'Bearer %E6%AC%8A', '權'],
                ['lower case scheme', 'bearer %E6%AC%8A', '權'],
                ['several spaces', 'BEARER    %E6%AC%8A   ', '權'],
                ['no header', null, ''],
                ['empty header', '', ''],
                ['scheme only', 'Bearer', ''],
                ['two values', 'Bearer a b', ''],
                ['another scheme', 'Basic YTpi', ''],
                ['scheme not at the start', 'x Bearer a', ''],
                ['text that can not be decoded', 'Bearer %zz', null],
            ]

            it('each header form gives the listed token, and the answer follows authenticate; a header that can not be decoded never reaches it', async function() {
                let seen = []
                let pass = true
                let opt = {
                    authenticate: (t) => {
                        seen.push(t)
                        return pass
                    },
                    funcs: { ok: () => 'done' },
                }
                await withBoot(mode, opt, async function(u) {
                    for (let [title, value, token] of rows) {
                        for (pass of [true, false]) {
                            seen.length = 0
                            let headers = value === null ? {} : { authorization: value }
                            let r = await json(u, undefined, { func: 'ok' }, headers)
                            let ok = pass && token !== null
                            assert.deepEqual(seen, token === null ? [] : [token], title)
                            assert.equal(r.status, ok ? 200 : 401, title)
                            assert.equal(r.text, ok ? '{"output":"done"}' : DENY, title)
                        }
                    }
                })
            })

            it('without authenticate only the header that can not be decoded is refused', async function() {
                await withBoot(mode, { funcs: { ok: () => 'done' } }, async function(u) {
                    for (let [title, value, token] of rows) {
                        let r = await json(u, undefined, { func: 'ok' }, value === null ? {} : { authorization: value })
                        assert.equal(r.status, token === null ? 401 : 200, title)
                    }
                })
            })

            it('a token inside the body is not used', async function() {
                let seen = []
                let calls = 0
                let opt = {
                    authenticate: (t) => {
                        seen.push(t)
                        return t === 'good'
                    },
                    funcs: { ok: () => ++calls },
                }
                await withBoot(mode, opt, async function(u) {
                    let r = await json(u, undefined, { token: 'good', func: 'ok' })
                    assert.equal(r.status, 401)
                    assert.equal(r.text, DENY)
                    assert.deepEqual(seen, [''])
                    assert.equal(calls, 0)
                })
            })

            it('a refused request is answered before its body arrives: 5 MB announced, nothing sent, 401 within 1 second', async function() {
                let seen = []
                let calls = 0
                let opt = {
                    authenticate: (t) => {
                        seen.push(t)
                        return false
                    },
                    funcs: { ok: () => ++calls },
                }
                await withBoot(mode, opt, async function(u) {
                    let q = openReq(u, { headers: { 'content-length': 5 * 1024 * 1024, ...bearer('bad') } })
                    try {
                        await until(() => q.ended, 'the 401', 1000)
                        assert.equal(q.status, 401)
                        assert.equal(q.text, DENY)
                        assert.deepEqual(seen, ['bad'])
                        assert.equal(calls, 0)
                    }
                    finally {
                        q.req.destroy()
                    }
                })
            })

            it('the api handler reached without a passed check answers the same 401 (second line of defence)', async function() {
                let calls = 0
                await withBoot(mode, { funcs: { ok: () => ++calls } }, async function(u, h) {
                    let route = h.server.table().find((r) => r.path === '/api')
                    let out = { headers: {} }
                    let res = {
                        type(v) {
                            out.type = v
                            return res
                        },
                        code(v) {
                            out.code = v
                            return res
                        },
                        header(k, v) {
                            out.headers[k] = v
                            return res
                        },
                    }
                    let toolkit = {
                        response(text) {
                            out.text = text
                            return res
                        },
                    }
                    await route.settings.handler({ headers: {}, info: {}, payload: { func: 'ok' } }, toolkit)
                    assert.deepEqual(out, { text: DENY, type: 'application/json', code: 401, headers: { 'www-authenticate': 'Bearer' } })
                    assert.equal(calls, 0)
                })
            })

        })

        describe('body size and time limits', function() {

            //sized, 恰n位元組之JSON本文
            function sized(n) {
                let head = '{"func":"ok","input":"'
                return `${head}${'x'.repeat(n - head.length - 2)}"}`
            }

            it('maxMessageBytes counts the unpacked body: the limit itself passes, one byte more is 413, also when it is small only while compressed', async function() {
                let calls = 0
                await withBoot(mode, { maxMessageBytes: 1000, funcs: { ok: () => ++calls } }, async function(u) {
                    let tooLarge = '{"output":{"err":"payload too large"},"reject":true}'
                    let r = await json(u, 'tk', sized(1000))
                    assert.equal(r.status, 200)
                    assert.equal(calls, 1)
                    r = await json(u, 'tk', sized(1001))
                    assert.equal(r.status, 413)
                    assert.equal(r.text, tooLarge)
                    assert.equal(r.headers.get('content-type'), JSON_TYPE)
                    for (let [n, status] of [[1000, 200], [5000, 413]]) {
                        let body = zlib.gzipSync(sized(n))
                        assert.ok(body.length < 1000)
                        r = await send(u, { headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', ...bearer('tk') }, body })
                        assert.equal(r.status, status, `gzip ${n}`)
                        if (status === 413) {
                            assert.equal(r.text, tooLarge)
                        }
                    }
                    assert.equal(calls, 2)
                })
            })

            describe('time limits (mock timers)', function() {

                beforeEach(function() {
                    mock.timers.enable({ apis: ['setTimeout'] })
                })
                afterEach(function() {
                    mock.timers.reset()
                })

                let head = '{"func":"ok","input":"'

                //withStall, 驗證通過後只送部分本體, 於伺服端已設定時限後執行fn(q, calls)
                async function withStall(length, fn) {
                    let calls = 0
                    let auths = 0
                    let opt = {
                        maxMessageBytes: 1000,
                        authenticate: () => {
                            auths += 1
                            return true
                        },
                        funcs: { ok: () => ++calls },
                    }
                    await withBoot(mode, opt, async function(u) {
                        let q = openReq(u, { headers: { 'content-length': length, ...bearer('tk') }, chunk: head })
                        try {
                            await until(() => auths === 1, 'authenticate')
                            await settle()
                            await fn(q, () => calls)
                        }
                        finally {
                            q.req.destroy()
                        }
                    })
                }

                for (let [title, length, ms] of [
                    ['a body announced above the limit that stalls', 5000, 60000],
                    ['a body announced exactly at the limit that stalls', 1000, 181000],
                    ['a body announced within the limit that stalls', 900, 181000],
                ]) {
                    it(`${title} is cut at ${ms} ms, not before`, async function() {
                        await withStall(length, async function(q, calls) {
                            mock.timers.tick(ms - 1)
                            await settle()
                            assert.equal(q.error, null)
                            assert.equal(q.req.destroyed, false)
                            mock.timers.tick(1)
                            await until(() => q.error !== null, 'the disconnect')
                            assert.equal(q.error, 'ECONNRESET')
                            assert.equal(q.status, null)
                            assert.equal(calls(), 0)
                        })
                    })
                }

                it('a body announced above the limit and sent in full within the time gets 413', async function() {
                    await withStall(5000, async function(q, calls) {
                        mock.timers.tick(59999)
                        q.req.end('x'.repeat(5000 - head.length))
                        await until(() => q.ended, 'the 413')
                        assert.equal(q.status, 413)
                        assert.equal(q.text, '{"output":{"err":"payload too large"},"reject":true}')
                        assert.equal(calls(), 0)
                    })
                })

                it('a body that arrives after the read limit (3 minutes) but before the cut gets 408', async function() {
                    await withStall(900, async function(q, calls) {
                        mock.timers.tick(180000)
                        await settle()
                        q.req.end('x'.repeat(900 - head.length))
                        await until(() => q.ended, 'the 408')
                        assert.equal(q.status, 408)
                        assert.equal(q.text, '{"output":{"err":"request timeout"},"reject":true}')
                        assert.equal(calls(), 0)
                    })
                })

                for (let enc of ['plain', 'gzip']) {
                    it(`a body that ends after the read limit (${enc}), for every kind of route: 408, and the service goes on`, async function() {
                        let seen = 0
                        let onPreAuth = {
                            method: (req, h) => {
                                seen += 1
                                return h.continue
                            },
                        }
                        let authenticate = () => {
                            seen += 1
                            return true
                        }
                        let routes = [
                            { method: 'POST', path: '/login', gate: 'login', options: { payload: { maxBytes: 1000 } }, handler: () => 'ok' },
                            { method: 'POST', path: '/public', gate: 'public', options: { payload: { maxBytes: 1000 }, ext: { onPreAuth } }, handler: () => 'ok' },
                            { method: 'PUT', path: '/api', gate: 'public', options: { payload: { maxBytes: 1000 }, ext: { onPreAuth } }, handler: () => 'ok' }, //與api同路徑而不同方法
                        ]
                        let body = Buffer.from(sized(200000))
                        if (enc === 'gzip') {
                            body = zlib.gzipSync(body)
                        }
                        let headers = { ...bearer('tk'), ...(enc === 'gzip' ? { 'content-encoding': 'gzip' } : {}) }
                        await withBoot(mode, { maxMessageBytes: 1000, authenticate, funcs: { ok: () => 'done' }, ...(mode === 'standalone' ? { routes } : {}) }, async function(u) {
                            let { unhandled } = await collectUnhandled(async function() {
                                for (let [method, path] of mode === 'standalone' ? [['POST', 'api'], ['POST', 'login'], ['POST', 'public'], ['PUT', 'api']] : [['POST', 'api']]) {
                                    seen = 0
                                    let q = openReq(u.replace(/api$/, path), { method, headers, chunk: body.subarray(0, 20) })
                                    await until(() => seen === 1, 'onPreAuth')
                                    await settle()
                                    mock.timers.tick(180000)
                                    await settle()
                                    q.req.end(body.subarray(20))
                                    await until(() => q.ended, 'the 408')
                                    assert.equal(q.status, 408, `${method} ${path}`)
                                    await settle(100)
                                    let r = await json(u, 'tk', { func: 'ok' })
                                    assert.deepEqual([r.status, r.text], [200, '{"output":"done"}'])
                                }
                            })
                            assert.deepEqual(unhandled, [])
                        })
                    })
                }

                it('a slow function is not cut: the body limits end when the handler starts', async function() {
                    let release = null
                    let opt = {
                        funcs: {
                            slow: () => new Promise((resolve) => {
                                release = () => resolve('slow done')
                            }),
                        },
                    }
                    await withBoot(mode, opt, async function(u) {
                        let pm = json(u, 'tk', { func: 'slow' })
                        await until(() => release !== null, 'the function')
                        mock.timers.tick(60 * 60 * 1000)
                        await settle()
                        release()
                        let r = await pm
                        assert.equal(r.status, 200)
                        assert.equal(r.text, '{"output":"slow done"}')
                    })
                })

                for (let [v, want] of [[1, 1], ['500', 500], [2147483647, 2147483647], [undefined, 10000], [null, 10000], [0, 10000], [-1, 10000], [1.5, 10000], [2147483648, 10000], ['x', 10000], [Infinity, 10000], [{}, 10000]]) {
                    it(`checkTimeoutMs ${typeof v === 'string' ? `'${v}'` : JSON.stringify(v) ?? 'undefined'} waits ${want} ms`, async function() {
                        let auths = 0
                        let sink = mkSink()
                        let opt = {
                            checkTimeoutMs: v,
                            funLog: sink.fn,
                            authenticate: () => {
                                auths += 1
                                return new Promise(() => {})
                            },
                        }
                        await withBoot(mode, opt, async function(u) {
                            let q = openReq(u, { headers: { 'content-length': 2, ...bearer('tk') } })
                            q.req.end('{}')
                            await until(() => auths === 1, 'authenticate')
                            mock.timers.tick(want - 1)
                            await settle()
                            assert.equal(q.status, null)
                            assert.deepEqual(sink.calls, [])
                            mock.timers.tick(1)
                            await until(() => q.ended, 'the 401')
                            assert.equal(q.status, 401)
                            assert.equal(sink.calls[0][2].message, `timeout[${want}ms]`)
                        })
                    })
                }

            })

            for (let [title, sent] of [['sent in full', true], ['not sent', false]]) {
                it(`the client leaves while authenticate is pending (body ${title}): the function is not called, no body timer stays, no unhandled rejection`, async function() {
                    let release = null
                    let calls = 0
                    let left = new Set() //尚未觸發亦未清除之本體時限計時器(181秒)
                    let set0 = globalThis.setTimeout
                    let clear0 = globalThis.clearTimeout
                    let made = 0
                    let atCall = null //函數開始執行時尚存之計時器數
                    let opt = {
                        authenticate: () => new Promise((resolve) => {
                            release = () => resolve(true)
                        }),
                        funcs: {
                            ok: () => {
                                atCall = left.size
                                return ++calls
                            },
                        },
                    }
                    await withBoot(mode, opt, async function(u, h) {
                        let raws = []
                        h.server.listener.on('request', (req, res) => raws.push(res))
                        globalThis.setTimeout = function(f, ms, ...rest) {
                            let t = set0(f, ms, ...rest)
                            if (ms === 181000) {
                                made += 1
                                left.add(t)
                            }
                            return t
                        }
                        globalThis.clearTimeout = function(t) {
                            left.delete(t)
                            return clear0(t)
                        }
                        try {
                            let { unhandled } = await collectUnhandled(async function() {
                                let body = '{"func":"ok"}'
                                let q = openReq(u, { headers: { 'content-length': body.length, ...bearer('tk') }, chunk: sent ? body : '' })
                                await until(() => release !== null, 'authenticate')
                                await settle()
                                q.req.destroy()
                                await until(() => raws[0].destroyed, 'the disconnect at the server')
                                release()
                                await settle()
                            })
                            assert.deepEqual(unhandled, [])
                            assert.equal(calls, 0)
                            assert.equal(left.size, 0)
                            assert.equal(made, 0) //已斷線者不設定計時器

                            //對照: 未斷線者設定一個, 於函數開始執行前即清除
                            release = null
                            let pm = json(u, 'tk', { func: 'ok' })
                            await until(() => release !== null, 'authenticate')
                            release()
                            assert.equal((await pm).text, '{"output":1}')
                            assert.equal(made, 1)
                            assert.equal(atCall, 0)
                            assert.equal(left.size, 0)
                        }
                        finally {
                            globalThis.setTimeout = set0
                            globalThis.clearTimeout = clear0
                            for (let t of left) {
                                clear0(t)
                            }
                        }
                    })
                })
            }

            it('the client leaves while its body is stalled: the body timer is cleared', async function() {
                let left = new Set()
                let set0 = globalThis.setTimeout
                let clear0 = globalThis.clearTimeout
                await withBoot(mode, { authenticate: () => true, funcs: {} }, async function(u) {
                    globalThis.setTimeout = function(f, ms, ...rest) {
                        let t = set0(f, ms, ...rest)
                        if (ms === 181000) {
                            left.add(t)
                        }
                        return t
                    }
                    globalThis.clearTimeout = function(t) {
                        left.delete(t)
                        return clear0(t)
                    }
                    try {
                        let q = openReq(u, { headers: { 'content-length': 900, ...bearer('tk') }, chunk: '{' })
                        await until(() => left.size === 1, 'the body timer')
                        q.req.destroy()
                        await until(() => left.size === 0, 'the body timer to be cleared')
                    }
                    finally {
                        globalThis.setTimeout = set0
                        globalThis.clearTimeout = clear0
                        for (let t of left) {
                            clear0(t)
                        }
                    }
                })
            })

        })

        describe('replies are JSON with output and reject only', function() {

            let ERR = (err) => `{"output":{"err":"${err}"},"reject":true}`

            it('each kind of request body gets the listed status and exact reply', async function() {
                let rows = [
                    ['empty', 'application/json', '', 200, INVALID],
                    ['null', 'application/json', 'null', 200, INVALID],
                    ['a string', 'application/json', '"x"', 200, INVALID],
                    ['a number', 'application/json', '5', 200, INVALID],
                    ['true', 'application/json', 'true', 200, INVALID],
                    ['an array', 'application/json', '[1,2]', 200, INVALID],
                    ['an empty object', 'application/json', '{}', 200, NOTFOUND],
                    ['cut JSON', 'application/json', '{', 400, ERR('bad request')],
                    ['a __proto__ key', 'application/json', '{"__proto__":{"a":1},"func":"ok"}', 400, ERR('bad request')],
                    ['text', 'text/plain', '{"func":"ok"}', 415, ERR('unsupported media type')],
                    ['a form', 'application/x-www-form-urlencoded', 'func=<b>MARK</b>', 415, ERR('unsupported media type')],
                    ['multipart', 'multipart/form-data; boundary=x', '--x\r\ncontent-disposition: form-data; name="func"\r\n\r\n<b>MARK</b>\r\n--x--\r\n', 415, ERR('unsupported media type')],
                    ['binary', 'application/octet-stream', Buffer.from([1, 2, 3, 0, 255]), 415, ERR('unsupported media type')],
                ]
                let calls = 0
                let sink = mkSink()
                await withBoot(mode, { authenticate: () => true, funLog: sink.fn, funcs: { ok: () => ++calls } }, async function(u) {
                    for (let [title, type, body, status, text] of rows) {
                        let r = await send(u, { headers: { 'content-type': type, ...bearer('tk') }, body })
                        assert.equal(r.status, status, title)
                        assert.equal(r.text, text, title)
                        assert.equal(r.headers.get('content-type'), JSON_TYPE, title)
                    }
                    assert.equal(calls, 0)
                    assert.deepEqual(sink.calls, []) //4xx不留紀錄
                })
            })

            it('a request without a content-type is read as JSON', async function() {
                let got = []
                let ok = (input) => `done ${got.push(input)}`
                await withBoot(mode, { authenticate: () => true, funcs: { ok } }, async function(u) {
                    let r = await send(u, { headers: bearer('tk'), body: new TextEncoder().encode('{"func":"ok","input":{"a":[1,null]}}') }) //位元組之本體, fetch不加content-type
                    assert.deepEqual([r.status, r.text], [200, '{"output":"done 1"}'])
                    r = await send(u, { headers: bearer('tk'), body: new TextEncoder().encode('{') })
                    assert.deepEqual([r.status, r.text], [400, ERR('bad request')])
                })
                assert.deepEqual(got, [{ a: [1, null] }])
            })

            it('request fields nested 5000 levels deep never break the reply', async function() {
                let D = deep()
                let bad = '{"output":{"err":"boom","name":"Error"},"reject":true}'
                let rows = [
                    ['_id, a working function', `{"_id":${D},"func":"ok"}`, 200, '{"output":"done"}'],
                    ['_id, a failing function', `{"_id":${D},"func":"bad"}`, 200, bad],
                    ['_id, an unknown function', `{"_id":${D},"func":"zzz"}`, 200, NOTFOUND],
                    ['_id, getFuncs', `{"_id":${D},"func":"getFuncs"}`, 200, '{"output":{"sys":"sys","funcs":["ok","bad"]}}'],
                    ['_id, a refused token', `{"_id":${D},"func":"ok"}`, 401, DENY, 'no'],
                    ['token', `{"token":${D},"func":"ok"}`, 200, '{"output":"done"}'],
                    ['func', `{"func":${D}}`, 200, NOTFOUND],
                    ['clientId', `{"clientId":${D},"func":"ok"}`, 200, '{"output":"done"}'],
                    ['an extra key', `{"extra":${D},"func":"ok"}`, 200, '{"output":"done"}'],
                    ['input', `{"input":${D},"func":"ok"}`, 200, '{"output":"done"}'],
                ]
                let opt = {
                    authenticate: (t) => t === 'tk',
                    onClientChange: () => {}, //使連線登記亦走到比較
                    funcs: {
                        ok: () => 'done',
                        bad: () => {
                            throw new Error('boom')
                        },
                    },
                }
                await withBoot(mode, opt, async function(u) {
                    for (let [title, body, status, text, token = 'tk'] of rows) {
                        let r = await json(u, token, body)
                        assert.equal(r.status, status, title)
                        assert.equal(r.text, text, title)
                    }
                })
            })

            it('seven kinds of replies hold only output and reject, reject only on the four failures, and never the request text', async function() {
                let opt = {
                    authenticate: (t) => t !== 'SECRET-TOKEN-no',
                    funcs: {
                        ok: () => 'done',
                        nothing: () => undefined,
                        bad: () => {
                            throw new Error('boom')
                        },
                        big: () => 1n,
                    },
                }
                let rows = [
                    ['success', 'ok', ['output'], 'SECRET-TOKEN'],
                    ['undefined', 'nothing', [], 'SECRET-TOKEN'],
                    ['a throwing function', 'bad', ['output', 'reject'], 'SECRET-TOKEN'],
                    ['output that can not be sent', 'big', ['output', 'reject'], 'SECRET-TOKEN'],
                    ['unknown function', 'SECRET-FUNC', ['output', 'reject'], 'SECRET-TOKEN'],
                    ['refused', 'ok', ['output', 'reject'], 'SECRET-TOKEN-no'],
                    ['getFuncs', 'getFuncs', ['output'], 'SECRET-TOKEN'],
                ]
                await withBoot(mode, opt, async function(u) {
                    for (let [title, func, keys, token] of rows) {
                        let r = await json(u, token, { clientId: 'SECRET-CLIENT', func, input: 'SECRET-INPUT', more: 'SECRET-MORE', reject: false, output: 'SECRET-OUT' })
                        assert.deepEqual(Object.keys(r.body).sort(), keys, title)
                        if (keys.includes('reject')) {
                            assert.equal(r.body.reject, true, title)
                        }
                        assert.ok(!r.text.includes('SECRET'), title)
                    }
                })
            })

        })

        describe('refused and not found calls', function() {

            it('5 ways to be refused x {getFuncs, existing, unknown function}: HTTP 401, JSON, WWW-Authenticate, readable across origins, no function called', async function() {
                let how = ''
                let calls = 0
                let acts = {
                    'false': () => false,
                    'throw': () => {
                        throw new Error('x')
                    },
                    'timeout': () => new Promise(() => {}),
                    'no header': (t) => t !== '',
                    'header that can not be decoded': () => true,
                }
                let opt = { authenticate: (t) => acts[how](t), checkTimeoutMs: 50, funcs: { ok: () => ++calls } }
                await withBoot(mode, opt, async function(u) {
                    for (how of Object.keys(acts)) {
                        let headers = { 'origin': 'http://page.example.com', 'content-type': 'application/json' }
                        if (how === 'header that can not be decoded') {
                            headers.authorization = 'Bearer %zz'
                        }
                        else if (how !== 'no header') {
                            headers.authorization = 'Bearer tk'
                        }
                        for (let func of ['getFuncs', 'ok', 'zzz']) {
                            let r = await send(u, { headers, body: JSON.stringify({ func }) })
                            let at = `${how} | ${func}`
                            assert.equal(r.status, 401, at)
                            assert.equal(r.headers.get('content-type'), JSON_TYPE, at)
                            assert.equal(r.headers.get('www-authenticate'), 'Bearer', at)
                            assert.ok(r.headers.get('access-control-allow-origin') !== null, at)
                            assert.equal(r.text, DENY, at)
                        }
                    }
                    assert.equal(calls, 0)
                })
            })

            it('not found {unknown name, not a string, not allowed for the token}: HTTP 200 with one fixed reply', async function() {
                let calls = 0
                let opt = {
                    authenticate: () => true,
                    filterFuncs: (t, fs) => fs.filter((v) => v !== 'closed'),
                    funcs: { ok: () => ++calls, closed: () => ++calls },
                }
                await withBoot(mode, opt, async function(u) {
                    for (let func of ['zzz', 5, ['ok'], null, 'closed']) {
                        let r = await json(u, 'tk', { func })
                        assert.equal(r.status, 200, String(func))
                        assert.equal(r.text, NOTFOUND, String(func))
                        assert.equal(r.headers.get('content-type'), JSON_TYPE)
                        assert.equal(r.headers.get('www-authenticate'), null)
                    }
                    assert.equal(calls, 0)
                })
            })

        })

    })

}


describe('WComorHapiServer body settings', function() {

    //mounted, 掛入未啟動之真實hapi伺服器, 回傳api路由之生效設定
    async function mounted(opt) {
        let server = Hapi.server({ port: 0, host: '127.0.0.1' })
        await new WComorHapiServer({ serverHapi: server, authenticate: () => true, ...opt })
        return server.table()[0].settings
    }

    it('maxMessageBytes: a valid value is used, anything else means 104857600', async function() {
        let rows = [
            [1, 1], ['4096', 4096], [2147483647, 2147483647],
            ...[undefined, null, 0, -1, 1.5, 'x', 2147483648, 4294967297, {}, true].map((v) => [v, 104857600]),
        ]
        for (let [v, want] of rows) {
            let s = await mounted({ maxMessageBytes: v })
            assert.equal(s.payload.maxBytes, want, String(v))
        }
    })

    it('the api route reads JSON only, with 3 minutes for the body and 5 minutes for the socket', async function() {
        let s = await mounted({})
        assert.deepEqual(s.payload.allow, ['application/json'])
        assert.equal(s.payload.multipart, false)
        assert.equal(s.payload.timeout, 180000)
        assert.equal(s.timeout.socket, 300000)
    })

})


describe('WComorHapiServer request target without a path', function() {
    this.timeout(60000)

    //伺服器置於子行程, 判定其於各請求之後仍在執行且照常受理
    for (let mode of ['standalone', 'external']) {
        it(`${mode}: 400 with the fixed reply for every method, and the api keeps working`, async function() {
            let r = await askNoPath(mode)
            assert.deepEqual(r.replies.map((v) => v.key), ['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS'].flatMap((m) => [`${m} x://h.test`, `${m} x://h.test?a=1`]))
            for (let v of r.replies) {
                assert.equal(v.status, 400, v.key)
                assert.equal(v.body, v.key.startsWith('HEAD') ? '' : '{"output":{"err":"bad request"},"reject":true}', v.key)
            }
            assert.equal(r.api, '{"output":1}')
            assert.equal(r.other, mode === 'external' ? 'other' : null)
            assert.equal(r.exited, false)
        })
    }

})


describe('WComorHapiServer on an external server with its own rules', function() {

    async function withHost(before, opt, fn) {
        let host = await startHost(async function(server) {
            await before(server)
            await new WComorHapiServer({ serverHapi: server, authenticate: () => true, ...opt })
        })
        try {
            await fn(host.url)
        }
        finally {
            await host.stop()
        }
    }

    it('an error thrown by an extension of that server: 500 with a fixed reply, the text goes only to the third argument of funLog', async function() {
        let sink = mkSink()
        let calls = 0
        await withHost(function(server) {
            server.ext('onPreHandler', function() {
                throw new TypeError('SECRET-ext /srv/app/x.js')
            })
        }, { funLog: sink.fn, funcs: { ok: () => ++calls } }, async function(u) {
            let r = await json(u, 'tk', { func: 'ok' })
            assert.equal(r.status, 500)
            assert.equal(r.text, '{"output":{"err":"internal server error"},"reject":true}')
            assert.equal(r.headers.get('content-type'), JSON_TYPE)
            assert.equal(calls, 0)
            assert.equal(sink.calls.length, 1)
            assert.deepEqual(sink.calls[0].slice(0, 2), [label('execFunction'), { fn: FN, reason: 'execFunction', errType: 'TypeError' }])
            assert.equal(sink.calls[0][2].message, 'SECRET-ext /srv/app/x.js')
        })
    })

    it('a status below 500 set by an extension of that server is kept, the reply is the fixed one and nothing is reported', async function() {
        let sink = mkSink()
        await withHost(function(server) {
            server.ext('onPreHandler', function() {
                throw new Error('SECRET-ext')
            })
            server.ext('onPreResponse', function(req, h) {
                req.response.output.statusCode = 499
                return h.continue
            })
        }, { funLog: sink.fn }, async function(u) {
            let r = await json(u, 'tk', { func: 'getFuncs' })
            assert.equal(r.status, 499)
            assert.equal(r.text, '{"output":{"err":"bad request"},"reject":true}')
            assert.deepEqual(sink.calls, [])
        })
    })

    it('one error object used for several routes: the reply of the api keeps its status and headers, and the other route answers the same before and after', async function() {
        let output = {
            statusCode: 401,
            payload: { statusCode: 401, error: 'Unauthorized', message: 'text of that server' },
            headers: { 'WWW-Authenticate': 'Own realm="a"', 'X-Own': 'own', 'Content-Type': 'text/plain' },
        }
        let shared = Object.assign(new Error('SECRET-shared'), { isBoom: true, isServer: false, output: structuredClone(output) })
        let calls = 0
        await withHost(function(server) {
            server.route({ method: 'POST', path: '/other', handler: () => 1 })
            server.ext('onPreHandler', function() {
                throw shared
            })
        }, { funcs: { ok: () => ++calls } }, async function(u) {
            let other = async () => {
                let r = await json(u.replace(/api$/, 'other'), 'tk', {})
                return { status: r.status, text: r.text, headers: Object.fromEntries([...r.headers].filter(([k]) => k !== 'date')) }
            }
            let before = await other()
            assert.deepEqual([before.status, JSON.parse(before.text)], [401, output.payload])
            for (let i = 0; i < 2; i++) {
                let r = await json(u, 'tk', { func: 'ok' })
                assert.equal(r.status, 401)
                assert.equal(r.text, DENY)
                assert.equal(r.headers.get('www-authenticate'), 'Own realm="a"')
                assert.equal(r.headers.get('x-own'), 'own')
                assert.equal(r.headers.get('content-type'), JSON_TYPE) //回覆一律為JSON
                assert.deepEqual(await other(), before)
            }
            assert.deepEqual(shared.output, output)
            assert.equal(calls, 0)
        })
    })

    //withHostExt, 該伺服器以routes.ext設全路由預設之擴充
    async function withHostExt(ext, opt, fn) {
        let server = Hapi.server({ port: 0, host: '127.0.0.1', debug: false, routes: { ext } })
        await new WComorHapiServer({ serverHapi: server, authenticate: () => true, ...opt })
        await server.start()
        try {
            await fn(`${server.info.uri}/api`)
        }
        finally {
            await server.stop({ timeout: 500 })
        }
    }

    it('onPreAuth in the routes.ext of that server runs before the check of this package: refused there, authenticate and the function are never called', async function() {
        let log = []
        let block = false
        let gate = (name) => ({
            method: (req, h) => {
                log.push(name)
                return block ? h.response({ from: name }).code(403).takeover() : h.continue
            },
        })
        let pass = {
            method: (req, h) => {
                log.push('pass')
                return h.continue
            },
        }
        let opt = {
            authenticate: (t) => {
                log.push(`authenticate ${t}`)
                return t === 'tk'
            },
            funcs: { ok: () => log.push('ok') && 1 },
        }
        for (let [ext, names] of [[gate('one'), ['one']], [[pass, gate('two')], ['pass', 'two']]]) {
            await withHostExt({ onPreAuth: ext }, opt, async function(u) {
                block = true
                log.length = 0
                let r = await json(u, 'tk', { func: 'ok' })
                assert.equal(r.status, 403)
                assert.deepEqual(r.body, { from: names.at(-1) })
                assert.deepEqual(log, names)

                //放行者照常驗證與執行
                block = false
                log.length = 0
                r = await json(u, 'tk', { func: 'ok' })
                assert.equal(r.status, 200)
                assert.equal(r.text, '{"output":1}')
                assert.deepEqual(log, [...names, 'authenticate tk', 'ok'])
                log.length = 0
                r = await json(u, 'no', { func: 'ok' })
                assert.equal(r.status, 401)
                assert.equal(r.text, DENY)
                assert.deepEqual(log, [...names, 'authenticate no'])
            })
        }
    })

    it('onPreAuth in the routes.ext of that server throws: 500 with the fixed reply, authenticate and the function are never called', async function() {
        let calls = 0
        let sink = mkSink()
        let ext = {
            onPreAuth: {
                method: () => {
                    throw new Error('SECRET-pre-auth')
                },
            },
        }
        await withHostExt(ext, { funLog: sink.fn, authenticate: () => ++calls > 0, funcs: { ok: () => ++calls } }, async function(u) {
            let r = await json(u, 'tk', { func: 'ok' })
            assert.equal(r.status, 500)
            assert.equal(r.text, '{"output":{"err":"internal server error"},"reject":true}')
        })
        assert.equal(calls, 0)
        assert.deepEqual(sink.msgs, [label('execFunction')])
    })

    it('onPreResponse in the routes.ext of that server runs on every reply, after the errors have been turned into the reply of this package', async function() {
        let seen = []
        let mark = (k) => ({
            method: (req, h) => {
                seen.push([k, req.response.isBoom === true, req.response.statusCode, req.response.source])
                req.response.header(k, '1')
                return h.continue
            },
        })
        for (let [ext, keys] of [[mark('x-a'), ['x-a']], [[mark('x-a'), { ...mark('x-b'), options: { timeout: 1000 } }], ['x-a', 'x-b']]]) {
            await withHostExt({ onPreResponse: ext }, { authenticate: (t) => t === 'tk', maxMessageBytes: 100, funcs: { ok: () => 1 } }, async function(u) {
                let rows = [
                    [['tk', { func: 'ok' }], 200, '{"output":1}'],
                    [['no', { func: 'ok' }], 401, DENY],
                    [['tk', { func: 'x'.repeat(200) }], 413, '{"output":{"err":"payload too large"},"reject":true}'],
                    [['tk', 'not json'], 400, '{"output":{"err":"bad request"},"reject":true}'],
                ]
                for (let [args, status, text] of rows) {
                    seen.length = 0
                    let r = await json(u, ...args)
                    assert.equal(r.status, status)
                    assert.equal(r.text, text)
                    assert.deepEqual(keys.map((k) => r.headers.get(k)), keys.map(() => '1'))
                    assert.deepEqual(seen, keys.map((k) => [k, false, status, text]))
                }
            })
        }
    })

    it('the other extensions in the routes.ext of that server stay in force', async function() {
        let log = []
        let ext = Object.fromEntries(['onPostAuth', 'onPreHandler', 'onPostHandler'].map((k) => [k, {
            method: (req, h) => {
                log.push(k)
                return h.continue
            },
        }]))
        await withHostExt(ext, { funcs: { ok: () => log.push('ok') && 1 } }, async function(u) {
            assert.equal((await json(u, 'tk', { func: 'ok' })).text, '{"output":1}')
            assert.deepEqual(log, ['onPostAuth', 'onPreHandler', 'ok', 'onPostHandler'])
        })
    })

    //scheme, 該伺服器自己之驗證策略
    function useStrategy(server, authenticate, cfg = {}) {
        server.auth.scheme('own', () => ({ authenticate }))
        server.auth.strategy('own', 'own')
        server.auth.default({ strategy: 'own', ...cfg })
    }

    it('refused by the auth strategy of that server: its status is kept, the reply is the fixed one and nothing is reported', async function() {
        let sink = mkSink()
        let calls = 0
        let opt = { funLog: sink.fn, funcs: { ok: () => ++calls } }
        await withHost(function(server) {
            //isMissing與output.headers, hapi對[沒有帶該策略所需之憑證]之約定形狀, 其回覆為401並帶該標頭
            let err = Object.assign(new Error('SECRET-strategy'), { isMissing: true, output: { headers: { 'WWW-Authenticate': 'Own' } } })
            useStrategy(server, (req, h) => h.unauthenticated(err))
        }, opt, async function(u) {
            let r = await json(u, 'tk', { func: 'ok' })
            assert.equal(r.status, 401)
            assert.equal(r.headers.get('www-authenticate'), 'Own')
            assert.equal(r.text, DENY)
        })
        await withHost(function(server) {
            useStrategy(server, (req, h) => h.authenticated({ credentials: { scope: ['a'] } }), { scope: ['b'] })
        }, opt, async function(u) {
            let r = await json(u, 'tk', { func: 'ok' })
            assert.equal(r.status, 403)
            assert.equal(r.text, '{"output":{"err":"bad request"},"reject":true}')
        })
        assert.equal(calls, 0)
        assert.deepEqual(sink.calls, [])
    })

})
