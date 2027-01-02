import assert from 'node:assert/strict'
import util from 'node:util'
import { mock } from 'node:test'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import { DENY, tick, until, settled, startHost, boot, withBoot, send, bearer, post, openReq, collectUnhandled, fakeHapiServer, realHapi, occupyPort, mkSink, mockWarn } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//本檔驗伺服端之名單過濾、啟動提示、自訂路由之gate、啟動與關閉、連線監聽函數與診斷出口
//皆為真實HTTP請求(127.0.0.1, port 0)或Hapi.server替身(不綁埠)
useNetGuard()


let MODES = ['external', 'standalone']
let FN = 'w-comor-hapi WComorHapiServer'
let HINT = `[${FN}] no verification is set, anyone who can connect can use this service; set opt.authenticate to require it`
let HINT_INFO = { fn: FN, reason: 'noAuthenticate' }
let NOFILTER = '{"output":{"err":"can not filter functions"},"reject":true}'
let NOTFOUND = '{"output":{"err":"can not find function"},"reject":true}'


//call
function call(u, func, input, token = 'tk') {
    return post(u, { clientId: 'c1', token, func, input })
}


//label
function label(what) {
    return `[${FN}] ${what} failed`
}


//refused, 建構須以固定訊息reject, 不同步拋錯
async function refused(opt, message) {
    let pm = null
    assert.doesNotThrow(function() {
        pm = new WComorHapiServer(opt)
    })
    let r = await settled(pm)
    assert.equal(r.ok, false, message)
    assert.equal(r.e.message, message)
}


describe('WComorHapiServer onClientChange with a request info that is not from hapi', function() {

    it('only the own values that are not objects are handed over', async function() {
        let api = null
        let got = []
        await new WComorHapiServer({
            serverHapi: { //只有route、ext函數之伺服器物件
                route: (r) => {
                    api = r
                },
                ext: () => {},
            },
            authenticate: () => true,
            funcs: { ok: () => 1 },
            onClientChange: (clients) => got.push(clients),
        })
        let res = { type: () => res, code: () => res, header: () => res }
        let h = { continue: Symbol('continue'), response: () => res }
        let headers = { authorization: 'Bearer SECRET-TOKEN' }
        let info = { remoteAddress: '192.0.2.1', remotePort: 5, id: null, _request: { headers }, list: [headers], f: () => headers }
        let req = { headers, info, raw: { req: { pipe: (dest) => dest } }, payload: Buffer.from('{"func":"ok"}'), route: { settings: { payload: {} } } }
        assert.equal(await api.options.ext.onPreAuth.at(-1).method(req, h), h.continue)
        await api.handler(req, h)
        assert.deepEqual(got.map((v) => v.length), [1, 0])
        assert.deepEqual(got[0][0].data, { headers: {}, info: { remoteAddress: '192.0.2.1', remotePort: 5, id: null } })
        assert.equal(info._request.headers, headers) //不改請求之物件
    })

})


for (let mode of MODES) {

    describe(`WComorHapiServer(${mode}) setup`, function() {

        describe('filterFuncs failures', function() {

            let ERR = ['Error', 'invalid filterFuncs result: must be an array']
            let rows = [
                ['throw', () => {
                    throw new TypeError('SECRET-filter')
                }, 'filterFuncs', 'TypeError', 'SECRET-filter'],
                ['reject', () => Promise.reject(new RangeError('SECRET-filter')), 'filterFuncs', 'RangeError', 'SECRET-filter'],
                ['never', () => new Promise(() => {}), 'filterFuncs (timeout)', 'Error', 'timeout[60ms]', { errCode: 'TIMEOUT' }],
                ['undefined', () => undefined, 'filterFuncs (result is not an array)', ...ERR],
                ['null', () => null, 'filterFuncs (result is not an array)', ...ERR],
                ['a string', () => 'ok', 'filterFuncs (result is not an array)', ...ERR],
                ['an array-like object', () => ({ 0: 'ok', length: 1 }), 'filterFuncs (result is not an array)', ...ERR],
                ['a number', () => 5, 'filterFuncs (result is not an array)', ...ERR],
                ['an array with an accessor that throws', () => Object.defineProperty([], 0, {
                    enumerable: true,
                    get() {
                        throw new TypeError('SECRET-filter')
                    },
                }), 'filterFuncs', 'TypeError', 'SECRET-filter'],
            ]

            it(`${rows.length} results x {getFuncs, existing, unknown function}: one fixed reply, one report each, no function called`, async function() {
                let f = null
                let calls = 0
                let sink = mkSink()
                let opt = { authenticate: () => true, filterFuncs: () => f(), checkTimeoutMs: 60, funLog: sink.fn, funcs: { ok: () => ++calls } }
                await withBoot(mode, opt, async function(u) {
                    let { unhandled } = await collectUnhandled(async function() {
                        for (let [title, fn, what, errType, message, code = {}] of rows) {
                            f = fn
                            for (let func of ['getFuncs', 'ok', 'zzz']) {
                                let at = `${title} | ${func}`
                                sink.calls.length = 0
                                let r = await call(u, func)
                                assert.equal(r.status, 200, at)
                                assert.equal(r.text, NOFILTER, at)
                                assert.equal(sink.calls.length, 1, at)
                                assert.deepEqual(sink.calls[0].slice(0, 2), [label(what), { fn: FN, reason: 'filterFuncs', errType, ...code }], at)
                                assert.equal(sink.calls[0][2].message, message, at)
                            }
                        }
                    })
                    assert.deepEqual(unhandled, [])
                    assert.equal(calls, 0)
                })
            })

            it('an unknown function also asks filterFuncs, exactly once', async function() {
                let asked = []
                let opt = {
                    authenticate: () => true,
                    filterFuncs: (token, funcs) => {
                        asked.push([token, funcs])
                        return funcs
                    },
                    funcs: { ok: () => 1 },
                }
                await withBoot(mode, opt, async function(u) {
                    let r = await call(u, 'zzz', undefined, 'T1')
                    assert.equal(r.text, NOTFOUND)
                    assert.deepEqual(asked, [['T1', ['ok']]])
                })
            })

        })

        describe('hint when no verification is set', function() {

            it('not given: exactly one hint, before the service is mounted or listening, whatever opt.debug is', async function() {
                for (let authenticate of [undefined, null]) {
                    for (let debug of [undefined, true]) {
                        let sink = mkSink()
                        await withBoot(mode, { authenticate, debug, funLog: sink.fn }, async function(u) {
                            await call(u, 'getFuncs')
                        })
                        assert.deepEqual(sink.calls.map((c) => c.slice(0, 2)), [[HINT, HINT_INFO]])
                        assert.equal(sink.calls[0][2], undefined)
                    }
                }
            })

            it('without funLog the hint goes to console.warn', async function() {
                let warn = mockWarn()
                try {
                    await withBoot(mode, { funLog: undefined }, async function(u) { //明給undefined, 蓋過測試工具所帶之funLog
                        await call(u, 'getFuncs')
                    })
                }
                finally {
                    warn.restore()
                }
                assert.deepEqual(warn.msgs, [HINT])
            })

            it('a function given: no hint', async function() {
                let sink = mkSink()
                await withBoot(mode, { authenticate: () => true, funLog: sink.fn }, async function(u) {
                    await call(u, 'getFuncs')
                })
                assert.deepEqual(sink.calls, [])
            })

            it('a misspelled key (authentication): the hint, and with opt.debug a warning about the unknown key', async function() {
                getOptReader.resetWarned()
                let sink = mkSink()
                await withBoot(mode, { authentication: () => true, debug: true, funLog: sink.fn }, async function() {})
                assert.deepEqual(sink.calls.map((c) => c.slice(0, 2)), [
                    [`[${FN}] invalid opt.authentication: unknown option, ignored`, { fn: FN, reason: 'unknown', key: 'authentication' }],
                    [HINT, HINT_INFO],
                ])
            })

            it('all declared keys given: opt.debug warns about none of them', async function() {
                getOptReader.resetWarned()
                let sink = mkSink()
                let opt = { port: 0, host: '127.0.0.1', apiName: 'api', authenticate: () => true, checkTimeoutMs: 100, filterFuncs: (t, fs) => fs, onClientChange: () => {}, funcs: {}, routes: [], maxMessageBytes: 100, debug: true, logDetail: false, funLog: sink.fn }
                await withBoot(mode, opt, async function() {})
                assert.deepEqual(sink.calls, [])
            })

            it('a funLog that throws or rejects on the hint does not stop the start', async function() {
                for (let funLog of [() => {
                    throw new Error('log boom')
                }, () => Promise.reject(new Error('log boom'))]) {
                    let { unhandled } = await collectUnhandled(function() {
                        return withBoot(mode, { funLog, funcs: { ok: () => 1 } }, async function(u) {
                            assert.equal((await call(u, 'ok')).text, '{"output":1}')
                        })
                    })
                    assert.deepEqual(unhandled, [])
                }
            })

        })

        describe('onClientChange', function() {

            it('changes made by the listener to the list or to opt do not reach the service or the next call; headers carry no authorization', async function() {
                let events = []
                let opt = {
                    authenticate: () => true,
                    funcs: { ok: () => 1 },
                    onClientChange: function(clients, o) {
                        events.push({ n: clients.length, port: o.port, headers: clients.map((c) => c.data.headers), info: clients.map((c) => typeof c.data.info.remoteAddress) })
                        clients.length = 0
                        o.port = 'changed'
                    },
                }
                await withBoot(mode, opt, async function(u, h) {
                    let port = mode === 'standalone' ? h.srv.port : 8080
                    for (let i = 0; i < 2; i++) {
                        let r = await send(u, { headers: { 'content-type': 'application/json', 'x-mark': 'm1', ...bearer('SECRET-TOKEN') }, body: '{"clientId":"c1","func":"ok"}' })
                        assert.equal(r.text, '{"output":1}')
                    }
                    await until(() => events.length === 4)
                    assert.deepEqual(events.map((e) => [e.n, e.port]), [[1, port], [0, port], [1, port], [0, port]])
                    for (let e of [events[0], events[2]]) {
                        assert.equal(e.headers[0]['x-mark'], 'm1')
                        assert.ok(!('authorization' in e.headers[0]))
                        assert.ok(!JSON.stringify(e.headers).includes('SECRET-TOKEN'))
                        assert.deepEqual(e.info, ['string'])
                    }
                })
            })

            it('info is a plain copy of the public request info: the token can not be reached from the list, the address can', async function() {
                let got = []
                let infos = []
                let opt = {
                    authenticate: () => true,
                    funcs: { ok: () => 1 },
                    onClientChange: (clients) => {
                        if (clients.length > 0) {
                            got.push(clients)
                        }
                    },
                }
                await withBoot(mode, opt, async function(u, h) {
                    h.server.ext('onPreHandler', (req, r) => {
                        infos.push(JSON.parse(JSON.stringify(req.info)))
                        assert.ok(util.inspect(req.info, { depth: null, showHidden: true }).includes('SECRET-TOKEN')) //前提: 原物件看得到token
                        return r.continue
                    })
                    let r = await post(u, { clientId: 'c1', token: 'SECRET-TOKEN', func: 'ok' })
                    assert.equal(r.text, '{"output":1}')
                })
                assert.equal(got.length, 1)
                assert.ok(!util.inspect(got[0], { depth: null, showHidden: true }).includes('SECRET-TOKEN'))
                assert.ok(!JSON.stringify(got[0]).includes('SECRET-TOKEN'))
                let info = got[0][0].data.info
                assert.equal(Object.getPrototypeOf(info), Object.prototype)
                assert.equal(info.remoteAddress, '127.0.0.1')
                assert.ok(Number.isInteger(info.remotePort))
                assert.deepEqual(info, infos[0])
                assert.deepEqual(Object.keys(info).sort(), ['acceptEncoding', 'completed', 'cors', 'host', 'hostname', 'id', 'received', 'referrer', 'remoteAddress', 'remotePort', 'responded'])
            })

            it('two requests of one client count once; the remaining one is still listed after the other ends', async function() {
                let sizes = []
                let release = {}
                let opt = {
                    authenticate: () => true,
                    funcs: {
                        slow: (k) => new Promise((resolve) => {
                            release[k] = () => resolve(k)
                        }),
                    },
                    onClientChange: (clients) => sizes.push(clients.map((c) => c.clientId)),
                }
                await withBoot(mode, opt, async function(u) {
                    let a = post(u, { clientId: 'A', token: 'tk', func: 'slow', input: 'a' })
                    await until(() => release.a !== undefined)
                    let a2 = post(u, { clientId: 'A', token: 'tk', func: 'slow', input: 'a2' })
                    await until(() => release.a2 !== undefined)
                    let b = post(u, { clientId: 'B', token: 'tk', func: 'slow', input: 'b' })
                    await until(() => release.b !== undefined)
                    release.b()
                    assert.equal((await b).body.output, 'b')
                    release.a2()
                    await a2
                    release.a()
                    await a
                    await until(() => sizes.length === 4)
                    assert.deepEqual(sizes, [['A'], ['A', 'B'], ['A'], []])
                })
            })

            it('only requests that passed the check and carry a JSON object count; a clientId that is not a string counts as empty', async function() {
                let ids = []
                let opt = {
                    authenticate: (t) => t === 'tk',
                    funcs: { ok: () => 1 },
                    onClientChange: (clients) => ids.push(clients.map((c) => c.clientId)),
                }
                await withBoot(mode, opt, async function(u) {
                    await call(u, 'ok', undefined, 'no') //被拒
                    let r = await send(u, { headers: { 'content-type': 'application/json', ...bearer('tk') }, body: '[1]' })
                    assert.equal(r.status, 400)
                    await tick()
                    assert.deepEqual(ids, [])
                    for (let clientId of [undefined, 5, { a: 1 }, '']) {
                        ids.length = 0
                        await post(u, { clientId, token: 'tk', func: 'ok' })
                        await until(() => ids.length === 2)
                        assert.deepEqual(ids, [[''], []])
                    }
                })
            })

        })

        describe('reports', function() {

            it('console output: label and safe summary; with opt.logDetail exactly true the masked error instead', async function() {
                let secret = 'mongodb://user:pa55word@db.local/x'
                for (let logDetail of [undefined, false, 'true', 1, true]) {
                    let w = mockWarn()
                    let opt = {
                        funLog: undefined,
                        logDetail,
                        authenticate: () => {
                            throw new TypeError(`down ${secret}`)
                        },
                    }
                    try {
                        await withBoot(mode, opt, async function(u) {
                            assert.equal((await call(u, 'getFuncs')).text, DENY)
                        })
                    }
                    finally {
                        w.restore()
                    }
                    assert.equal(w.calls.length, 1, String(logDetail))
                    assert.equal(w.calls[0].length, 2)
                    assert.equal(w.calls[0][0], label('authenticate'))
                    if (logDetail === true) {
                        assert.equal(w.calls[0][1].message, 'down mongodb://***@db.local/x')
                    }
                    else {
                        assert.deepEqual(w.calls[0][1], { fn: FN, reason: 'authenticate', errType: 'TypeError' }, String(logDetail))
                    }
                }
            })

            it('credentials inside the error are masked in the third argument of funLog; an allowed code is kept in the second', async function() {
                let sink = mkSink()
                let opt = {
                    funLog: sink.fn,
                    authenticate: () => Promise.reject(Object.assign(new Error('mongodb://user:pa55word@db.local/x'), { code: 'ECONNREFUSED' })),
                }
                await withBoot(mode, opt, async function(u) {
                    await call(u, 'getFuncs')
                })
                assert.deepEqual(sink.infos, [{ fn: FN, reason: 'authenticate', errType: 'Error', errCode: 'ECONNREFUSED' }])
                assert.equal(sink.calls[0][2].message, 'mongodb://***@db.local/x')
            })

            it('a funLog that throws or rejects on a report does not change the reply', async function() {
                for (let funLog of [() => {
                    throw new Error('log boom')
                }, () => Promise.reject(new Error('log boom'))]) {
                    let opt = { funLog, authenticate: () => 1 }
                    let { unhandled } = await collectUnhandled(function() {
                        return withBoot(mode, opt, async function(u) {
                            let r = await call(u, 'getFuncs')
                            assert.equal(r.status, 401)
                            assert.equal(r.text, DENY)
                        })
                    })
                    assert.deepEqual(unhandled, [])
                }
            })

        })

    })

}


describe('WComorHapiServer refuses unreadable opt.funcs', function() {

    it('an accessor or a proxy that throws: fixed message without the original text, no server is created or mounted, no hint', async function() {
        let bad = [
            Object.defineProperty({}, 'ok', {
                enumerable: true,
                get() {
                    throw new Error('SECRET-getter-text')
                },
            }),
            new Proxy({}, {
                ownKeys() {
                    throw new Error('SECRET-getter-text')
                },
            }),
        ]
        for (let funcs of bad) {
            let sink = mkSink()
            let mounted = []
            let fk = fakeHapiServer()
            try {
                await refused({ funcs, funLog: sink.fn }, 'invalid opt.funcs: must be a readable object')
                await refused({ funcs, funLog: sink.fn, serverHapi: { route: (r) => mounted.push(r), ext: () => {} } }, 'invalid opt.funcs: must be a readable object')
            }
            finally {
                fk.restore()
            }
            assert.equal(fk.servers.length, 0)
            assert.deepEqual(mounted, [])
            assert.deepEqual(sink.calls, [])
        }
    })

})


describe('WComorHapiServer opt.routes needs a gate', function() {

    let handler = () => 'x'

    //rows: [標題, routes, 訊息]
    let GATE = 'must be \'public\' or \'login\''
    let OPTIONS = 'must be a plain object without ext.onPreAuth'
    let revoked = Proxy.revocable({}, {})
    revoked.revoke()
    let rows = [
        ...[['missing', {}], ['empty', { gate: '' }], ['wrong case', { gate: 'Login' }], ['true', { gate: true }], ['null', { gate: null }], ['an object', { gate: { can: 'x' } }]].map(([t, g]) => [
            `gate ${t}`, [{ method: 'GET', path: '/a', handler, ...g }], `invalid opt.routes[0].gate: ${GATE} (GET /a)`,
        ]),
        ['several at once, in order', [
            { method: 'GET', path: '/a', handler },
            { method: 'GET', path: '/ok', gate: 'public', handler },
            { method: 'POST', path: '/b', gate: 'x', handler },
        ], `invalid opt.routes[0].gate, opt.routes[2].gate: ${GATE} (GET /a, POST /b)`],
        ['a list of methods', [{ method: ['GET', 'POST'], path: '/a', handler }], `invalid opt.routes[0].gate: ${GATE} (GET,POST /a)`],
        ['no method', [{ path: '/a', handler }], `invalid opt.routes[0].gate: ${GATE} (? /a)`],
        ['an empty list of methods', [{ method: [], path: '/a', handler }], `invalid opt.routes[0].gate: ${GATE} (? /a)`],
        ['a list holding a method that is not text', [{ method: ['GET', 5], path: '/a', handler }], `invalid opt.routes[0].gate: ${GATE} (? /a)`],
        ['no path', [{ method: 'GET', handler }], `invalid opt.routes[0].gate: ${GATE} (GET ?)`],
        ['an empty path', [{ method: 'GET', path: '', handler }], `invalid opt.routes[0].gate: ${GATE} (GET ?)`],
        ['elements that are not plain objects (checked before gate)', [{ method: 'GET', path: '/a' }, null, 'x', [], revoked.proxy], 'invalid opt.routes[1], opt.routes[2], opt.routes[3], opt.routes[4]: must be a plain object'],
        ['a hole', [{ method: 'GET', path: '/a', gate: 'public' }, , { method: 'GET', path: '/b', gate: 'public' }], 'invalid opt.routes[1]: must be a plain object'], //eslint-disable-line no-sparse-arrays
        ['login with options as a function', [{ method: 'GET', path: '/a', gate: 'login', handler, options: () => ({}) }], `invalid opt.routes[0].options: ${OPTIONS}`],
        ['login with options that is not an object', [{ method: 'GET', path: '/a', gate: 'login', handler, options: 5 }], `invalid opt.routes[0].options: ${OPTIONS}`],
        ['login with its own ext.onPreAuth, and one with the old key config', [
            { method: 'GET', path: '/ok', gate: 'login', handler, options: {} },
            { method: 'GET', path: '/a', gate: 'login', handler, options: { ext: { onPreAuth: { method: handler } } } },
            { method: 'GET', path: '/b', gate: 'login', config: { handler } },
        ], `invalid opt.routes[1].options, opt.routes[2].options: ${OPTIONS}`],
    ]
    for (let [title, routes, message] of rows) {
        it(`${title}: refused with the whole list, no server is created, no hint`, async function() {
            let fk = fakeHapiServer()
            let sink = mkSink()
            try {
                await refused({ routes, funLog: sink.fn }, message)
            }
            finally {
                fk.restore()
            }
            assert.equal(fk.servers.length, 0)
            assert.deepEqual(sink.calls, [])
        })
    }

    it('an accepted route reaches hapi without gate and with its other settings; the given objects are not changed', async function() {
        let fk = fakeHapiServer()
        let onPostAuth = { method: handler }
        let options = Object.freeze({ tags: ['t'], payload: { maxBytes: 5 }, ext: Object.freeze({ onPostAuth }) })
        let routes = [
            Object.freeze({ method: 'POST', path: '/a', gate: 'login', handler, options }),
            Object.freeze({ method: 'GET', path: '/b', gate: 'login', handler }),
            Object.freeze({ method: 'GET', path: '/n', gate: 'login', handler, options: null }),
            Object.freeze({ method: 'GET', path: '/c', gate: 'public', options: handler }),
            Object.freeze({ method: 'GET', path: '/d', gate: 'public', config: { handler } }),
        ]
        try {
            await new WComorHapiServer({ routes, authenticate: () => true })
        }
        finally {
            fk.restore()
        }
        let isFn = (v) => typeof v === 'function'
        let got = fk.servers[0].routes.slice(1).map((r) => ({ ...r })) //處理函數已包一層(見api-server-stream), 於此只驗其為函數後換回, 以比對其餘之鍵
        for (let [o, key] of [[got[0], 'handler'], [got[1], 'handler'], [got[2], 'handler'], [got[3], 'options'], [got[4].config, 'handler']]) {
            assert.ok(isFn(o[key]))
            o[key] = handler
        }
        assert.ok(isFn(got[0].options.ext.onPreAuth.method))
        assert.deepEqual(got[0], { method: 'POST', path: '/a', handler, options: { ...options, ext: { onPostAuth, onPreAuth: got[0].options.ext.onPreAuth } } })
        for (let [i, path] of [[1, '/b'], [2, '/n']]) {
            assert.ok(isFn(got[i].options.ext.onPreAuth.method))
            assert.deepEqual(got[i], { method: 'GET', path, handler, options: { ext: { onPreAuth: got[i].options.ext.onPreAuth } } })
        }
        assert.deepEqual(got[3], { method: 'GET', path: '/c', options: handler })
        assert.deepEqual(got[4], { method: 'GET', path: '/d', config: { handler } })
        assert.equal(routes[0].gate, 'login')
        assert.deepEqual(Object.keys(options.ext), ['onPostAuth'])
        assert.deepEqual([routes[0].handler, routes[3].options, routes[4].config.handler], [handler, handler, handler])
    })

    it('login: the same check and the same refusal as the api route; public: no check; a list of methods works', async function() {
        let calls = []
        let auths = 0
        let mk = (name) => (req) => {
            calls.push(`${req.method} ${name}`)
            return name
        }
        let opt = {
            authenticate: (t) => {
                auths += 1
                return t === '權杖 1/+%'
            },
            routes: [
                { method: ['GET', 'POST'], path: '/mine', gate: 'login', handler: mk('mine') },
                { method: 'GET', path: '/open', gate: 'public', handler: mk('open') },
            ],
        }
        await withBoot('standalone', opt, async function(u) {
            let base = u.replace(/\/api$/, '')
            for (let method of ['GET', 'POST']) {
                for (let headers of [{}, bearer('no'), { authorization: 'Bearer %zz' }]) {
                    let r = await send(`${base}/mine`, { method, headers })
                    assert.equal(r.status, 401)
                    assert.equal(r.text, DENY)
                    assert.equal(r.headers.get('www-authenticate'), 'Bearer')
                    assert.equal(r.headers.get('content-type'), 'application/json; charset=utf-8')
                }
            }
            assert.deepEqual(calls, [])
            assert.equal(auths, 4)
            for (let method of ['GET', 'POST']) {
                let r = await send(`${base}/mine`, { method, headers: bearer('權杖 1/+%') })
                assert.equal(r.status, 200)
                assert.equal(r.text, 'mine')
            }
            let r = await send(`${base}/open`, { method: 'GET' })
            assert.equal(r.text, 'open')
            assert.deepEqual(calls, ['get mine', 'post mine', 'get open'])
            assert.equal(auths, 6)
        })
    })

    it('login without authenticate is open, as the api route is', async function() {
        let opt = { routes: [{ method: 'GET', path: '/mine', gate: 'login', handler: () => 'mine' }] }
        await withBoot('standalone', opt, async function(u) {
            let r = await send(u.replace(/api$/, 'mine'), { method: 'GET' })
            assert.equal(r.text, 'mine')
        })
    })

    it('login: the payload settings of the route stay its own; a handler slower than its payload timeout + 1 second is not cut', async function() {
        mock.timers.enable({ apis: ['setTimeout'] })
        try {
            let release = null
            let opt = {
                authenticate: () => true,
                routes: [{
                    method: 'POST',
                    path: '/slow',
                    gate: 'login',
                    options: { payload: { maxBytes: 50, timeout: 100 } },
                    handler: () => new Promise((resolve) => {
                        release = () => resolve('slow done')
                    }),
                }],
            }
            await withBoot('standalone', opt, async function(u) {
                let url = u.replace(/api$/, 'slow')
                let pm = send(url, { headers: { 'content-type': 'application/json', ...bearer('tk') }, body: '{}' })
                await until(() => release !== null)
                mock.timers.tick(60 * 60 * 1000)
                for (let i = 0; i < 20; i++) {
                    await tick()
                }
                release()
                let r = await pm
                assert.equal(r.status, 200)
                assert.equal(r.text, 'slow done')

                //宣告超過該路由自己之上限而停住者: 60秒斷線
                let q = openReq(url, { headers: { 'content-length': 51, ...bearer('tk') }, chunk: '{' })
                for (let i = 0; i < 30; i++) {
                    await tick()
                }
                mock.timers.tick(59999)
                for (let i = 0; i < 30; i++) {
                    await tick()
                }
                assert.equal(q.error, null)
                mock.timers.tick(1)
                await until(() => q.error !== null, 'the disconnect')
                assert.equal(q.error, 'ECONNRESET')
            })
        }
        finally {
            mock.timers.reset()
        }
    })

    it('login: a body within the limit that arrives slowly is not cut; its read time is the payload timeout of the route', async function() {
        mock.timers.enable({ apis: ['setTimeout'] })
        try {
            let auths = 0
            let opt = {
                authenticate: () => {
                    auths += 1
                    return true
                },
                routes: [{ method: 'POST', path: '/upload', gate: 'login', options: { payload: { timeout: false } }, handler: () => 'stored' }],
            }
            await withBoot('standalone', opt, async function(u) {
                let q = openReq(u.replace(/api$/, 'upload'), { headers: { 'content-length': 2, ...bearer('tk') }, chunk: '{' })
                await until(() => auths === 1, 'authenticate')
                for (let i = 0; i < 30; i++) {
                    await tick()
                }
                mock.timers.tick(60 * 60 * 1000)
                for (let i = 0; i < 30; i++) {
                    await tick()
                }
                assert.equal(q.error, null)
                q.req.end('}')
                await until(() => q.ended, 'the reply')
                assert.equal(q.status, 200)
                assert.equal(q.text, 'stored')
            })
        }
        finally {
            mock.timers.reset()
        }
    })

    it('the live route table equals the permission table below, and every route that is not public refuses calls without a valid token', async function() {

        //權限表: 新增或移除路由者須同時改此表
        let table = [
            ['post', '/api', 'login'],
            ['get', '/open', 'public'],
            ['get', '/mine', 'login'],
            ['post', '/mine', 'login'],
            ['delete', '/item/{id}', 'login'],
        ]
        let calls = 0
        let hit = () => ++calls
        let opt = {
            authenticate: (t) => t === 'good',
            funcs: { ok: hit },
            routes: [
                { method: 'GET', path: '/open', gate: 'public', handler: () => 'open' },
                { method: ['GET', 'POST'], path: '/mine', gate: 'login', handler: hit },
                { method: 'DELETE', path: '/item/{id}', gate: 'login', handler: hit },
            ],
        }
        await withBoot('standalone', opt, async function(u, h) {
            let base = u.replace(/\/api$/, '')
            let live = h.server.table().map((r) => `${r.method} ${r.path}`).sort()
            assert.deepEqual(live, table.map(([m, p]) => `${m} ${p}`).sort())
            for (let [method, path, gate] of table) {
                if (gate === 'public') {
                    continue
                }
                for (let headers of [{}, bearer('bad')]) {
                    let body = method === 'get' ? undefined : '{"func":"ok"}'
                    let r = await send(base + path.replace('{id}', '1'), { method: method.toUpperCase(), headers: { 'content-type': 'application/json', ...headers }, body })
                    assert.equal(r.status, 401, `${method} ${path}`)
                    assert.equal(r.text, DENY, `${method} ${path}`)
                }
            }
            assert.equal(calls, 0)
            let r = await send(`${base}/open`, { method: 'GET' })
            assert.equal(r.text, 'open')
        })
    })

})


describe('WComorHapiServer start and close', function() {

    it('own server: resolves { port, close } with the real port, on the given host', async function() {
        let rh = realHapi()
        let srv
        try {
            srv = await new WComorHapiServer({ port: 0, host: '127.0.0.1', authenticate: () => true, funcs: { ok: () => 1 } })
            assert.deepEqual(Object.keys(srv).sort(), ['close', 'port'])
            assert.equal(srv.port, rh.servers[0].server.info.port)
            assert.ok(srv.port > 0)
            assert.equal(rh.servers[0].cfg.host, '127.0.0.1')
            assert.equal(rh.servers[0].server.info.host, '127.0.0.1')
            let r = await call(`http://127.0.0.1:${srv.port}/api`, 'ok')
            assert.equal(r.text, '{"output":1}')
        }
        finally {
            rh.restore()
            await srv.close()
        }
    })

    it('own server: close() lets a running call finish, refuses new connections, frees the port, and gives the same promise again', async function() {
        let release = null
        let opt = {
            port: 0,
            host: '127.0.0.1',
            funLog: () => {},
            funcs: {
                slow: () => new Promise((resolve) => {
                    release = () => resolve('slow done')
                }),
            },
        }
        let srv = await new WComorHapiServer(opt)
        let u = `http://127.0.0.1:${srv.port}/api`
        let pm = call(u, 'slow')
        await until(() => release !== null)
        let p1 = srv.close()
        assert.ok(p1 instanceof Promise)
        assert.equal(srv.close(), p1)
        let q = openReq(u)
        await until(() => q.error !== null)
        assert.equal(q.error, 'ECONNREFUSED')
        release()
        let r = await pm
        assert.equal(r.text, '{"output":"slow done"}')
        await p1
        assert.equal(srv.close(), p1)
        let again = await new WComorHapiServer({ ...opt, port: srv.port }) //同一埠可立即再用
        assert.equal(again.port, srv.port)
        await again.close()
    })

    it('own server: close() asks hapi to stop once, waiting at most 5 seconds', async function() {
        let fk = fakeHapiServer()
        try {
            let srv = await new WComorHapiServer({ authenticate: () => true })
            assert.deepEqual(fk.servers[0].stops, [])
            await srv.close()
            await srv.close()
            assert.deepEqual(fk.servers[0].stops, [{ timeout: 5000 }])
        }
        finally {
            fk.restore()
        }
    })

    it('a port in use: rejects with EADDRINUSE and the hint was given once', async function() {
        let busy = await occupyPort()
        let sink = mkSink()
        try {
            let r = await settled(new WComorHapiServer({ port: busy.port, host: '127.0.0.1', funLog: sink.fn }))
            assert.equal(r.ok, false)
            assert.equal(r.e.code, 'EADDRINUSE')
            assert.deepEqual(sink.msgs, [HINT])
        }
        finally {
            await busy.close()
        }
    })

    it('the hint comes before listening and before mounting on an external server', async function() {
        let fk = fakeHapiServer()
        let at = null
        try {
            await new WComorHapiServer({
                funLog: () => {
                    at = fk.servers[0].started
                }
            })
            assert.equal(at, false)
            let mounted = []
            await new WComorHapiServer({
                serverHapi: { route: (r) => mounted.push(r), ext: () => {} },
                funLog: () => {
                    at = mounted.length
                }
            })
            assert.equal(at, 0)
            assert.equal(mounted.length, 1)
        }
        finally {
            fk.restore()
        }
    })

    it('invalid opt gives no hint', async function() {
        let fk = fakeHapiServer()
        let sink = mkSink()
        let funLog = sink.fn
        try {
            await refused({ port: -1, funLog }, 'invalid opt.port: must be an integer from 0 to 65535')
            await refused({ host: '', funLog }, 'invalid opt.host: must be a non-empty string')
            await refused({ filterFuncs: 5, funLog }, 'invalid opt.filterFuncs: must be a function')
            await refused({ authenticate: 5, funLog }, 'invalid opt.authenticate: must be a function')
            await refused({ serverHapi: {}, funLog }, 'invalid opt.serverHapi: must be a hapi server')
        }
        finally {
            fk.restore()
        }
        assert.deepEqual(sink.calls, [])
        assert.equal(fk.servers.length, 0)
    })

    it('external server: the route is mounted during construction and the promise resolves { port: null, close }', async function() {
        let host = await startHost(async function(server) {
            let pm = new WComorHapiServer({ serverHapi: server, authenticate: () => true })
            assert.deepEqual(server.table().map((r) => r.path), ['/api']) //未await即已掛載
            let srv = await pm
            assert.deepEqual(Object.keys(srv).sort(), ['close', 'port'])
            assert.equal(srv.port, null)
        })
        await host.stop()
    })

    it('external server: after close() the api answers 503 before asking authenticate; a running call finishes; other routes keep working', async function() {
        let release = null
        let auths = 0
        let h = await boot('external', {
            authenticate: () => {
                auths += 1
                return true
            },
            funcs: {
                slow: () => new Promise((resolve) => {
                    release = () => resolve('slow done')
                }),
            },
        })
        try {
            h.server.route({ method: 'GET', path: '/other', handler: () => 'other' })
            let pm = call(h.url, 'slow')
            await until(() => release !== null)
            let p1 = h.srv.close()
            assert.ok(p1 instanceof Promise)
            assert.equal(h.srv.close(), p1)
            await p1
            auths = 0
            let r = await call(h.url, 'getFuncs')
            assert.equal(r.status, 503)
            assert.equal(r.text, '{"output":{"err":"server is closed"},"reject":true}')
            assert.equal(r.headers.get('content-type'), 'application/json; charset=utf-8')
            assert.equal(auths, 0)
            release()
            assert.equal((await pm).text, '{"output":"slow done"}')
            let o = await send(h.url.replace(/api$/, 'other'), { method: 'GET' })
            assert.equal(o.text, 'other')
        }
        finally {
            await h.stop()
        }
    })

})
