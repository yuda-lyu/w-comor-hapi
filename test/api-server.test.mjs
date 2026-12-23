import assert from 'node:assert/strict'
import vm from 'node:vm'
import axios from 'axios'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { startHost, post, collectUnhandled, fakeHapiServer, realHapiAtZero, occupyPort, mkSink, mockWarn, tick } from './tools/hapiHelper.mjs'


//本檔皆為真實HTTP請求(127.0.0.1, port 0由系統配發)或Hapi.server替身(不綁埠), 不外連, 不占固定埠
//mode: 'external'為opt.serverHapi傳入外部hapi伺服器, 'standalone'為套件自建hapi伺服器(以包裝使其綁127.0.0.1之port 0)


//mkFuncs
function mkFuncs(calls) {
    return {
        'add': async function({ p1, p2 }) {
            calls.push('add')
            return p1 + p2
        },
        'minu': async function({ p1, p2 }) {
            calls.push('minu')
            return p1 - p2
        },
        'group.plus': async function({ p1, p2 }) {
            calls.push('group.plus')
            return p1 * p2
        },
    }
}


//boot, 依mode啟動伺服器, 回傳 { url, stop }
async function boot(mode, opt) {
    let apiName = typeof opt.apiName === 'string' && opt.apiName !== '' ? opt.apiName : 'api'
    if (mode === 'external') {
        let h = await startHost(function(server) {
            new WComorHapiServer({ ...opt, serverHapi: server })
        })
        return { url: h.url, stop: h.stop }
    }
    let rh = realHapiAtZero()
    try {
        new WComorHapiServer({ port: 8099, ...opt }) //port 8099經包裝改為0, 不會綁定
        let uri = await rh.started(0)
        return {
            url: `${uri}/${apiName}`,
            async stop() {
                await rh.stopAll()
            },
        }
    }
    finally {
        rh.restore()
    }
}


//call
function call(u, func, input, token = 'tk') {
    return post(u, { clientId: 'c1', token, func, input })
}


//assertCleanReply, 連線上實際送出之回覆原文不得含stack、函數原始碼(本檔之函數原始碼以SECRET-SOURCE標記)與憑證原文
function assertCleanReply(text) {
    assert.ok(!text.includes('.mjs'), text) //stack含檔案路徑
    assert.ok(!/\\n\s+at /.test(text), text) //stack之'at'列
    assert.ok(!text.includes('SECRET-SOURCE'), text)
    assert.ok(!text.includes('function '), text)
    assert.ok(!text.includes('pa55word'), text)
    assert.ok(!text.includes('user:'), text)
}


//MSG_SERIALIZE, 函數之回傳值無法經JSON傳輸時之固定詞彙
let MSG_SERIALIZE = 'can not serialize output'


//NO_OUTPUT, 回覆不帶output鍵之期望值標記
let NO_OUTPUT = Symbol('no output key')


//UNSENDABLE, 回傳值無法經JSON傳輸之函數
let UNSENDABLE = [
    ['function', async () => function secretSource() {
        return 'SECRET-SOURCE'
    }],
    ['async function value', async () => async () => 'SECRET-SOURCE'],
    ['class', async () => class SecretSource {}],
    ['symbol', async () => Symbol('s')],
    ['object whose toJSON returns undefined', async () => ({ a: 1, toJSON: () => undefined })],
    ['BigInt', async () => 1n],
    ['object holding a BigInt', async () => ({ n: 1n })],
    ['circular object', async () => {
        let o = { a: 1 }
        o.o = o
        return o
    }],
    ['object whose toJSON throws', async () => ({
        toJSON() {
            throw new Error('toJSON boom')
        },
    })],
    ['object whose toJSON getter throws', async () => Object.defineProperty({}, 'toJSON', {
        enumerable: true,
        get() {
            throw new Error('getter boom')
        },
    })],
]


//SENDABLE, 回傳值可傳輸或原本即省略者: 期望之回覆output與修改前同
let SENDABLE = [
    ['undefined', async () => undefined, NO_OUTPUT],
    ['null', async () => null, null],
    ['NaN', async () => NaN, null],
    ['zero', async () => 0, 0],
    ['empty string', async () => '', ''],
    ['false', async () => false, false],
    ['string', async () => 'x', 'x'],
    ['array', async () => [1, 'a', null], [1, 'a', null]],
    ['object holding a function and a symbol (the members are dropped)', async () => ({ a: 1, f: () => 'SECRET-SOURCE', s: Symbol('s') }), { a: 1 }],
    ['Date', async () => new Date(0), '1970-01-01T00:00:00.000Z'],
    ['object whose toJSON returns a value', async () => ({ toJSON: () => ({ z: 1 }) }), { z: 1 }],
    ['object with a toJSON member that is not a function', async () => ({ toJSON: 5 }), { toJSON: 5 }],
]


//withBoot, 啟動後執行fn, 結束一定停止
async function withBoot(mode, opt, fn) {
    let h = await boot(mode, opt)
    try {
        return await fn(h.url)
    }
    finally {
        await h.stop()
    }
}


for (let mode of ['external', 'standalone']) {

    describe(`WComorHapiServer(${mode})`, function() {

        describe('legit calls keep working', function() {

            it('getFuncs lists all function names; add and group.plus return results', async function() {
                let calls = []
                await withBoot(mode, { funcs: mkFuncs(calls) }, async function(u) {
                    let r = await call(u, 'getFuncs')
                    assert.equal(r.status, 200)
                    assert.deepEqual(r.body.output, { sys: 'sys', funcs: ['add', 'minu', 'group.plus'] })
                    assert.equal(r.body.func, 'getFuncs')
                    assert.equal(r.body.token, 'tk') //回應含token與func欄位(傳輸格式不變)
                    assert.ok(!('input' in r.body)) //回應不含原input
                    let r1 = await call(u, 'add', { p1: 1, p2: 2 })
                    assert.equal(r1.status, 200)
                    assert.equal(r1.body.output, 3)
                    assert.ok(!('reject' in r1.body)) //成功時無reject欄位
                    let r2 = await call(u, 'group.plus', { p1: 3, p2: 4 })
                    assert.equal(r2.body.output, 12)
                    assert.deepEqual(calls, ['add', 'group.plus'])
                })
            })

            it('concurrent calls each get their own result', async function() {
                await withBoot(mode, { funcs: mkFuncs([]) }, async function(u) {
                    let ps = []
                    for (let i = 0; i < 12; i++) {
                        ps.push(call(u, 'add', { p1: i, p2: 100 }))
                    }
                    let rs = await Promise.all(ps)
                    assert.deepEqual(rs.map((r) => r.body.output), [...Array(12).keys()].map((i) => i + 100))
                })
            })

            it('sync function, input passthrough, undefined result has no output key', async function() {
                let seen = []
                let funcs = {
                    echo: function(input) {
                        seen.push(input)
                        return input
                    },
                    nothing: function() {
                        return undefined
                    },
                }
                await withBoot(mode, { funcs }, async function(u) {
                    let r = await call(u, 'echo', { a: [1, { b: 'x' }] })
                    assert.deepEqual(r.body.output, { a: [1, { b: 'x' }] })
                    let r0 = await call(u, 'echo') //無input
                    assert.equal(seen[1], undefined)
                    assert.ok(!('output' in r0.body))
                    let rn = await call(u, 'nothing')
                    assert.equal(rn.status, 200)
                    assert.ok(!('output' in rn.body))
                    assert.deepEqual(seen[0], { a: [1, { b: 'x' }] })
                })
            })

            it('function keeps `this` bound to an object holding its sibling members', async function() {
                let funcs = {
                    base: 10,
                    helper: function(x) {
                        return x + this.base
                    },
                    viaThis: function({ p1 }) {
                        return this.helper(p1)
                    },
                }
                await withBoot(mode, { funcs }, async function(u) {
                    let r = await call(u, 'viaThis', { p1: 5 })
                    assert.equal(r.body.output, 15)
                })
            })

            it('onClientChange gets (clients, opt) when a request starts and ends, opt carries the effective settings', async function() {
                let events = []
                let done
                let pm = new Promise(function(resolve) {
                    done = resolve
                })
                let opt = {
                    name: 'my-server',
                    funcs: mkFuncs([]),
                    onClientChange: function(clients, o) {
                        events.push({ n: clients.length, clientId: clients.length > 0 ? clients[0].clientId : '', connId: clients.length > 0 ? typeof clients[0].connId : '', hasData: clients.length > 0 ? typeof clients[0].data.headers : '', apiName: o.apiName, port: o.port, routes: o.routes, name: o.name })
                        if (clients.length === 0) {
                            done()
                        }
                    },
                }
                await withBoot(mode, opt, async function(u) {
                    await post(u, { clientId: 'client-xyz', token: 'tk', func: 'add', input: { p1: 1, p2: 1 } })
                    await Promise.race([pm, new Promise((resolve, reject) => setTimeout(() => reject(new Error('onClientChange end event not fired')), 4000).unref())])
                })
                let port = mode === 'standalone' ? 8099 : 8080 //standalone為所給之port, external未給取預設8080
                assert.deepEqual(events, [
                    { n: 1, clientId: 'client-xyz', connId: 'string', hasData: 'object', apiName: 'api', port, routes: [], name: 'my-server' },
                    { n: 0, clientId: '', connId: '', hasData: '', apiName: 'api', port, routes: [], name: 'my-server' },
                ])
            })

        })

        describe('onClientChange failures are reported and never break a request', function() {

            let secret = 'SECRET-listener-text'
            let tag = '[w-comor-hapi WComorHapiServer]'
            let info = { fn: 'w-comor-hapi WComorHapiServer', reason: 'onClientChange' }

            it('a listener that throws at request start and end: the call succeeds, each failure is reported once, no unhandled rejection', async function() {
                let sink = mkSink()
                let sizes = []
                let opt = {
                    funcs: mkFuncs([]),
                    funLog: sink.fn,
                    onClientChange: function(clients) {
                        sizes.push(clients.length)
                        throw new TypeError(secret)
                    },
                }
                let { unhandled } = await collectUnhandled(async function() {
                    await withBoot(mode, opt, async function(u) {
                        let r1 = await call(u, 'add', { p1: 1, p2: 2 })
                        assert.equal(r1.status, 200)
                        assert.equal(r1.body.output, 3)
                        await sink.waitFor(2)
                        let r2 = await call(u, 'minu', { p1: 5, p2: 2 })
                        assert.equal(r2.status, 200)
                        assert.equal(r2.body.output, 3)
                        await sink.waitFor(4)
                    })
                })
                assert.deepEqual(unhandled, [])
                assert.deepEqual(sizes, [1, 0, 1, 0]) //失敗不使連線登記殘留: 第二個請求開始時只有自己, 且監聽函數每次仍被呼叫
                assert.deepEqual(sink.msgs, Array(4).fill(`${tag} onClientChange failed (TypeError)`))
                assert.deepEqual(sink.infos, Array(4).fill(info))
                assert.ok(!sink.msgs.join('\n').includes(secret), 'the report must not carry the error message')
            })

            it('a listener that returns a rejected promise is reported once per failure, no unhandled rejection', async function() {
                let sink = mkSink()
                let opt = {
                    funcs: mkFuncs([]),
                    funLog: sink.fn,
                    onClientChange: async function() {
                        throw new RangeError(secret)
                    },
                }
                let { unhandled } = await collectUnhandled(async function() {
                    await withBoot(mode, opt, async function(u) {
                        let r = await call(u, 'add', { p1: 1, p2: 2 })
                        assert.equal(r.status, 200)
                        assert.equal(r.body.output, 3)
                        await sink.waitFor(2)
                    })
                })
                assert.deepEqual(unhandled, [])
                assert.deepEqual(sink.msgs, Array(2).fill(`${tag} onClientChange failed (RangeError)`))
                assert.deepEqual(sink.infos, Array(2).fill(info))
                assert.ok(!sink.msgs.join('\n').includes(secret), 'the report must not carry the error message')
            })

            it('a listener that does not fail reports nothing, whatever it returns', async function() {
                for (let ret of [undefined, 'x', 5, async () => 'ok', Promise.resolve(1)]) {
                    let sink = mkSink()
                    let n = 0
                    let done
                    let pm = new Promise((resolve) => {
                        done = resolve
                    })
                    let opt = {
                        funcs: mkFuncs([]),
                        funLog: sink.fn,
                        onClientChange: function(clients) {
                            n++
                            if (clients.length === 0) {
                                done()
                            }
                            return typeof ret === 'function' ? ret() : ret
                        },
                    }
                    let { unhandled } = await collectUnhandled(async function() {
                        await withBoot(mode, opt, async function(u) {
                            let r = await call(u, 'add', { p1: 1, p2: 2 })
                            assert.equal(r.body.output, 3)
                            await pm
                        })
                    })
                    assert.deepEqual(unhandled, [])
                    assert.equal(n, 2)
                    assert.deepEqual(sink.msgs, [])
                }
            })

            it('without a usable funLog the report goes to console.warn (a non-function funLog is not used)', async function() {
                for (let funLog of [undefined, 5, 'x', null]) {
                    let w = mockWarn()
                    let opt = {
                        funcs: mkFuncs([]),
                        funLog,
                        onClientChange: function() {
                            throw new TypeError(secret)
                        },
                    }
                    try {
                        await withBoot(mode, opt, async function(u) {
                            let r = await call(u, 'add', { p1: 1, p2: 2 })
                            assert.equal(r.body.output, 3)
                            await w.waitFor(2)
                        })
                    }
                    finally {
                        w.restore()
                    }
                    assert.deepEqual(w.msgs, Array(2).fill(`${tag} onClientChange failed (TypeError)`), `funLog ${String(funLog)}`)
                }
            })

            it('a funLog that throws or rejects does not break the call and raises no unhandled rejection', async function() {
                for (let mk of [(f) => function(m, i) {
                    f(m, i)
                    throw new Error(secret)
                }, (f) => async function(m, i) {
                    f(m, i)
                    throw new Error(secret)
                }]) {
                    let sink = mkSink()
                    let opt = {
                        funcs: mkFuncs([]),
                        funLog: mk(sink.fn),
                        onClientChange: function() {
                            throw new TypeError(secret)
                        },
                    }
                    let { unhandled } = await collectUnhandled(async function() {
                        await withBoot(mode, opt, async function(u) {
                            let r = await call(u, 'add', { p1: 1, p2: 2 })
                            assert.equal(r.status, 200)
                            assert.equal(r.body.output, 3)
                            await sink.waitFor(2)
                        })
                    })
                    assert.deepEqual(unhandled, [])
                    assert.equal(sink.msgs.length, 2)
                }
            })

        })

        describe('authenticate: reject, throw, non-Promise (CH8)', function() {

            it('resolve(true) passes and the token is passed once per request', async function() {
                let seen = []
                let opt = {
                    funcs: mkFuncs([]),
                    authenticate: async function(token) {
                        seen.push(token)
                        return true
                    },
                }
                await withBoot(mode, opt, async function(u) {
                    let r = await call(u, 'add', { p1: 1, p2: 2 }, 'T1')
                    assert.equal(r.body.output, 3)
                    assert.deepEqual(seen, ['T1'])
                })
            })

            it('resolve(false) is denied with a fixed message and the function is not called', async function() {
                let calls = []
                let opt = {
                    funcs: mkFuncs(calls),
                    authenticate: async function() {
                        return false
                    },
                }
                await withBoot(mode, opt, async function(u) {
                    let token = 'SECRET-TOKEN-123'
                    let r = await call(u, 'add', { p1: 1, p2: 2 }, token)
                    assert.equal(r.status, 200)
                    assert.deepEqual(r.body.output, { err: 'can not authenticate token' }) //固定詞彙, 不回顯token
                    assert.ok(!('reject' in r.body))
                    let g = await call(u, 'getFuncs', undefined, token)
                    assert.deepEqual(g.body.output, { err: 'can not authenticate token' })
                    assert.deepEqual(calls, [])
                })
            })

            it('rejecting authenticate fails the request promptly, with no hang and no unhandled rejection', async function() {
                let calls = []
                let opt = {
                    funcs: mkFuncs(calls),
                    authenticate: function() {
                        return Promise.reject(new Error('backend down SECRET-DB'))
                    },
                }
                await withBoot(mode, opt, async function(u) {
                    let { result, unhandled } = await collectUnhandled(async function() {
                        let r = await call(u, 'add', { p1: 1, p2: 2 }, 'SECRET-TOKEN-123') //有界等待, 永懸時逾時而失敗
                        let g = await call(u, 'getFuncs', undefined, 'SECRET-TOKEN-123')
                        return [r, g]
                    })
                    assert.deepEqual(unhandled, [])
                    for (let r of result) {
                        assert.equal(r.status, 200)
                        assert.deepEqual(r.body.output, { err: 'can not authenticate token' }) //不含token與驗證端之訊息
                    }
                    assert.deepEqual(calls, [])
                })
            })

            it('authenticate that throws (sync or async) fails closed without unhandled rejection', async function() {
                for (let authenticate of [
                    function() {
                        throw new Error('sync boom')
                    },
                    async function() {
                        throw new Error('async boom')
                    },
                ]) {
                    let calls = []
                    await withBoot(mode, { funcs: mkFuncs(calls), authenticate }, async function(u) {
                        let { result, unhandled } = await collectUnhandled(function() {
                            return call(u, 'add', { p1: 1, p2: 2 })
                        })
                        assert.deepEqual(unhandled, [])
                        assert.equal(result.status, 200)
                        assert.deepEqual(result.body.output, { err: 'can not authenticate token' })
                        assert.deepEqual(calls, [])
                    })
                }
            })

            it('authenticate returning a non-Promise is accepted by truthiness', async function() {
                for (let [v, ok] of [[true, true], [1, true], ['y', true], [false, false], [undefined, false], [null, false], [0, false], ['', false]]) {
                    let calls = []
                    let authenticate = function() {
                        return v
                    }
                    await withBoot(mode, { funcs: mkFuncs(calls), authenticate }, async function(u) {
                        let r = await call(u, 'add', { p1: 1, p2: 2 })
                        assert.equal(r.status, 200, `return ${String(v)}`)
                        if (ok) {
                            assert.equal(r.body.output, 3, `return ${String(v)}`)
                        }
                        else {
                            assert.deepEqual(r.body.output, { err: 'can not authenticate token' }, `return ${String(v)}`)
                            assert.deepEqual(calls, [])
                        }
                    })
                }
            })

            it('authenticate and filterFuncs not given (undefined, null) mean no authentication and no filtering (unchanged)', async function() {
                for (let v of [undefined, null]) {
                    await withBoot(mode, { funcs: mkFuncs([]), authenticate: v, filterFuncs: v }, async function(u) {
                        let r = await call(u, 'add', { p1: 1, p2: 2 })
                        assert.equal(r.body.output, 3)
                        let g = await call(u, 'getFuncs')
                        assert.deepEqual(g.body.output.funcs, ['add', 'minu', 'group.plus'])
                    })
                }
            })

        })

        describe('func name check (CH9)', function() {

            let bad = [
                ['array with a valid name and an unknown name', ['add', 'zzz']],
                ['array with an unknown name and a valid name', ['zzz', 'add']],
                ['array holding only a valid name', ['add']],
                ['empty array', []],
                ['object', { add: 1 }],
                ['number', 5],
                ['null', null],
                ['true', true],
                ['empty string', ''],
                ['unknown name', 'zzz'],
                ['inherited name constructor', 'constructor'],
                ['inherited name toString', 'toString'],
                ['inherited name __proto__', '__proto__'],
                ['inherited name hasOwnProperty', 'hasOwnProperty'],
            ]
            for (let [title, func] of bad) {
                it(`func as ${title} is not found and no function is called`, async function() {
                    let calls = []
                    await withBoot(mode, { funcs: mkFuncs(calls) }, async function(u) {
                        let { result, unhandled } = await collectUnhandled(function() {
                            return call(u, func, { p1: 1, p2: 2 })
                        })
                        assert.deepEqual(unhandled, [])
                        assert.equal(result.status, 200)
                        assert.deepEqual(result.body.output, { err: 'can not find function' })
                        assert.deepEqual(calls, [])
                    })
                })
            }

            it('missing func field is not found', async function() {
                let calls = []
                await withBoot(mode, { funcs: mkFuncs(calls) }, async function(u) {
                    let r = await post(u, { clientId: 'c1', token: 'tk', input: { p1: 1, p2: 2 } })
                    assert.equal(r.status, 200)
                    assert.deepEqual(r.body.output, { err: 'can not find function' })
                    assert.deepEqual(calls, [])
                })
            })

            it('the not found message does not echo the func name or the token', async function() {
                await withBoot(mode, { funcs: mkFuncs([]) }, async function(u) {
                    let r = await call(u, 'SECRET-FUNC-XYZ', { p1: 1 }, 'SECRET-TOKEN-123')
                    assert.equal(r.body.output.err, 'can not find function')
                    assert.ok(!r.body.output.err.includes('SECRET'))
                })
            })

        })

        describe('function throws or rejects (CH9)', function() {

            class MyErr extends TypeError {}

            let cases = [
                ['throw Error', function() {
                    throw new Error('boom1')
                }, { err: 'boom1', name: 'Error' }],
                ['reject Error', () => Promise.reject(new Error('boom2')), { err: 'boom2', name: 'Error' }],
                ['Error with string code', () => Promise.reject(Object.assign(new Error('m3'), { code: 'E_X' })), { err: 'm3', name: 'Error', code: 'E_X' }],
                ['Error with number code', () => Promise.reject(Object.assign(new Error('m4'), { code: 42 })), { err: 'm4', name: 'Error', code: 42 }],
                ['Error with object code is not passed', () => Promise.reject(Object.assign(new Error('m5'), { code: { a: 1 } })), { err: 'm5', name: 'Error' }],
                ['Error subclass', () => Promise.reject(new MyErr('m6')), { err: 'm6', name: 'TypeError' }],
                ['Error with empty message uses the name', () => Promise.reject(new RangeError('')), { err: 'RangeError', name: 'RangeError' }],
                ['reject string', () => Promise.reject('plain text'), { err: 'plain text' }],
                ['reject object', () => Promise.reject({ a: 1 }), { err: '{"a":1}' }],
                ['reject number', () => Promise.reject(42), { err: '42' }],
                ['reject null', () => Promise.reject(null), { err: 'null' }],
                ['reject undefined', () => Promise.reject(), { err: 'undefined' }],
                ['reject symbol', () => Promise.reject(Symbol('s')), { err: 'Symbol(s)' }],
                ['reject circular object', function() {
                    let o = {}
                    o.o = o
                    return Promise.reject(o)
                }, { err: '{"o":"[Circular]"}' }],
                ['reject circular object with null prototype (String() of it throws)', function() {
                    let o = Object.create(null)
                    o.o = o
                    return Promise.reject(o)
                }, { err: '{"o":"[Circular]"}' }],
                ['throw circular object with null prototype (sync)', function() {
                    let o = Object.create(null)
                    o.o = o
                    throw o
                }, { err: '{"o":"[Circular]"}' }],
                ['reject Error whose message getter throws', function() {
                    let e = new Error('x')
                    Object.defineProperty(e, 'message', {
                        get() {
                            throw new Error('getter boom')
                        },
                    })
                    return Promise.reject(e)
                }, { err: '[Getter/Setter]', name: 'Error' }],
                ['reject object whose toString throws and which is circular', function() {
                    let o = {
                        toString() {
                            throw new Error('ts boom')
                        },
                    }
                    o.o = o
                    return Promise.reject(o)
                }, { err: '{"o":"[Circular]"}' }],

                //以下依wsemi cvErr: 函數不送原始碼, 憑證遮蔽, code只收有限數字或非空字串, 他realm之錯誤視為錯誤
                ['throw a function (its source is not sent)', function() {
                    throw function secretSource() { //eslint-disable-line no-throw-literal
                        return 'SECRET-SOURCE'
                    }
                }, { err: '[Function]' }],
                ['reject a class (its source is not sent)', () => Promise.reject(class SecretSource {}), { err: '[Function]' }],
                ['reject object whose message is a function', () => Promise.reject({
                    message: function secretSource() {
                        return 'SECRET-SOURCE'
                    },
                }), { err: '[Function]' }],
                ['Error with a connection string in its message', () => Promise.reject(new Error('connect mongodb://user:pa55word@db.local/x')), { err: 'connect mongodb://***@db.local/x', name: 'Error' }],
                ['reject string with a connection string', () => Promise.reject('connect mongodb://user:pa55word@db.local/x'), { err: 'connect mongodb://***@db.local/x' }],
                ['reject object with a password key', () => Promise.reject({ password: 'pa55word', a: 1 }), { err: '{"password":"***","a":1}' }],
                ['reject non-Error object with a string message', () => Promise.reject({ message: 'm', code: 'E1' }), { err: 'm' }],
                ['reject plain object with name and message', () => Promise.reject({ name: 'N', message: 'm' }), { err: 'm' }],
                ['reject class instance with name, message and code (seen as an error)', function() {
                    class Fail {
                        constructor() {
                            this.name = 'N'
                            this.message = 'm'
                            this.code = 'C'
                        }
                    }
                    return Promise.reject(new Fail())
                }, { err: 'm', name: 'N', code: 'C' }],
                ['reject object with a non-string message', () => Promise.reject({ message: 5, a: 1 }), { err: '5' }],
                ['reject object with an empty message', () => Promise.reject({ message: '', a: 1 }), { err: 'unknown error' }],
                ['Error with code 0', () => Promise.reject(Object.assign(new Error('m'), { code: 0 })), { err: 'm', name: 'Error', code: 0 }],
                ['Error with empty string code', () => Promise.reject(Object.assign(new Error('m'), { code: '' })), { err: 'm', name: 'Error' }],
                ['Error with NaN code', () => Promise.reject(Object.assign(new Error('m'), { code: NaN })), { err: 'm', name: 'Error' }],
                ['Error with Infinity code', () => Promise.reject(Object.assign(new Error('m'), { code: Infinity })), { err: 'm', name: 'Error' }],
                ['Error with boolean code', () => Promise.reject(Object.assign(new Error('m'), { code: true })), { err: 'm', name: 'Error' }],
                ['Error from another realm (vm)', () => Promise.reject(vm.runInNewContext('new RangeError("other realm")')), { err: 'other realm', name: 'RangeError' }],
                ['Error with empty name', () => Promise.reject(Object.assign(new Error('m'), { name: '' })), { err: 'm' }],
                ['Error with a non-string name', () => Promise.reject(Object.assign(new Error('m'), { name: 5 })), { err: 'm' }],
                ['Error with a non-string message', () => Promise.reject(Object.assign(new Error(), { message: 5 })), { err: 'Error', name: 'Error' }],
                ['Error with empty message and name', () => Promise.reject(Object.assign(new Error(''), { name: '' })), { err: 'unknown error' }],
                ['Error with empty message and a cause (cause is not sent)', () => Promise.reject(new Error('', { cause: new Error('SECRET-SOURCE') })), { err: 'Error', name: 'Error' }],
                ['reject empty string', () => Promise.reject(''), { err: 'unknown error' }],
                ['reject boolean', () => Promise.reject(false), { err: 'false' }],
                ['reject NaN', () => Promise.reject(NaN), { err: 'NaN' }],
                ['reject Infinity', () => Promise.reject(Infinity), { err: 'Infinity' }],
                ['reject bigint', () => Promise.reject(10n), { err: '10' }],
                ['reject array', () => Promise.reject([1, 'a']), { err: '[1,"a"]' }],
                ['reject Date', () => Promise.reject(new Date(0)), { err: '1970-01-01T00:00:00.000Z' }],
                ['reject Map', () => Promise.reject(new Map([['a', 1]])), { err: '[object Map]' }],
                ['reject RegExp', () => Promise.reject(/ab/g), { err: '/ab/g' }],
                ['reject Buffer', () => Promise.reject(Buffer.from('ab')), { err: '[Binary 2 bytes]' }],
                ['reject object whose toJSON returns undefined', () => Promise.reject({ toJSON: () => undefined, a: 1 }), { err: 'unknown error' }],
            ]
            for (let [title, fn, expected] of cases) {
                it(`${title}: answers {err} with reject flag, not a 500, no stack, no unhandled rejection`, async function() {
                    let funcs = { ...mkFuncs([]), bad: fn }
                    await withBoot(mode, { funcs }, async function(u) {
                        let { result, unhandled } = await collectUnhandled(function() {
                            return call(u, 'bad', { p1: 1 })
                        })
                        assert.deepEqual(unhandled, [])
                        assert.equal(result.status, 200)
                        assert.deepEqual(result.body.output, expected)
                        assert.equal(result.body.reject, true)
                        assertCleanReply(result.text) //不含stack、函數原始碼與憑證原文
                        let r = await call(u, 'add', { p1: 1, p2: 2 }) //其後仍可正常呼叫
                        assert.equal(r.body.output, 3)
                    })
                })
            }

            it('a reject flag carried by the request is dropped: only a real function failure sets it', async function() {
                let funcs = { ...mkFuncs([]), bad: () => Promise.reject(new Error('e')) }
                await withBoot(mode, { funcs, authenticate: async (t) => t === 'ok' }, async function(u) {
                    let send = (token, func) => post(u, { clientId: 'c1', token, func, input: { p1: 1, p2: 2 }, reject: true })
                    let a = await send('ok', 'add')
                    assert.equal(a.body.output, 3)
                    assert.ok(!('reject' in a.body), 'successful call')
                    let g = await send('ok', 'getFuncs')
                    assert.ok(!('reject' in g.body), 'getFuncs')
                    let n = await send('ok', 'zzz')
                    assert.deepEqual(n.body.output, { err: 'can not find function' })
                    assert.ok(!('reject' in n.body), 'not found')
                    let d = await send('no', 'add')
                    assert.deepEqual(d.body.output, { err: 'can not authenticate token' })
                    assert.ok(!('reject' in d.body), 'denied')
                    let b = await send('ok', 'bad')
                    assert.equal(b.body.reject, true)
                    assert.deepEqual(b.body.output, { err: 'e', name: 'Error' })
                })
            })

        })

        describe('function output that can not be sent', function() {

            for (let [title, fn] of UNSENDABLE) {
                it(`${title}: answers ${MSG_SERIALIZE} with reject flag, not a 500, and the server keeps working`, async function() {
                    let funcs = { ...mkFuncs([]), out: fn }
                    await withBoot(mode, { funcs }, async function(u) {
                        let { result, unhandled } = await collectUnhandled(function() {
                            return call(u, 'out', { p1: 1 })
                        })
                        assert.deepEqual(unhandled, [])
                        assert.equal(result.status, 200)
                        //回覆之形狀與其他回覆同: 回顯請求欄位(除input), 加output與reject
                        assert.deepEqual(result.body, { clientId: 'c1', token: 'tk', func: 'out', output: { err: MSG_SERIALIZE }, reject: true })
                        assertCleanReply(result.text)
                        let r = await call(u, 'add', { p1: 1, p2: 2 })
                        assert.equal(r.body.output, 3)
                    })
                })
            }

            it('a plain object output without toJSON is serialized once (no extra pass to check it)', async function() {
                let reads = 0
                let funcs = {
                    out: async () => ({
                        get a() {
                            reads += 1
                            return 1
                        },
                    }),
                }
                await withBoot(mode, { funcs }, async function(u) {
                    let r = await call(u, 'out')
                    assert.deepEqual(r.body.output, { a: 1 })
                })
                assert.equal(reads, 1)
            })

            for (let [title, fn, expected] of SENDABLE) {
                it(`${title}: unchanged`, async function() {
                    let funcs = { out: fn }
                    await withBoot(mode, { funcs }, async function(u) {
                        let r = await call(u, 'out')
                        assert.equal(r.status, 200)
                        assert.ok(!('reject' in r.body))
                        if (expected === NO_OUTPUT) {
                            assert.deepEqual(r.body, { clientId: 'c1', token: 'tk', func: 'out' }) //無output鍵
                        }
                        else {
                            assert.deepEqual(r.body.output, expected)
                        }
                    })
                })
            }

        })

        describe('filterFuncs is per token (CH10)', function() {

            function mkOpt(calls, extra) {
                return {
                    funcs: mkFuncs(calls),
                    filterFuncs: async function(token, funcs) {
                        if (token === 'A') {
                            return funcs.filter((n) => n === 'add')
                        }
                        if (token === 'B') {
                            return funcs.filter((n) => n !== 'group.plus')
                        }
                        return funcs
                    },
                    ...extra,
                }
            }

            it('getFuncs result depends only on that token, in any order', async function() {
                await withBoot(mode, mkOpt([]), async function(u) {
                    let seq = ['B', 'A', 'C', 'B', 'A', 'C']
                    let want = { A: ['add'], B: ['add', 'minu'], C: ['add', 'minu', 'group.plus'] }
                    for (let t of seq) {
                        let r = await call(u, 'getFuncs', undefined, t)
                        assert.deepEqual(r.body.output, { sys: 'sys', funcs: want[t] }, `token ${t}`)
                    }
                })
            })

            it('a call is checked against the list of its own token, even without getFuncs first', async function() {
                let calls = []
                await withBoot(mode, mkOpt(calls), async function(u) {
                    let a = await call(u, 'minu', { p1: 5, p2: 2 }, 'A')
                    assert.deepEqual(a.body.output, { err: 'can not find function' })
                    assert.deepEqual(calls, [])
                    let a2 = await call(u, 'add', { p1: 5, p2: 2 }, 'A')
                    assert.equal(a2.body.output, 7)
                    let b = await call(u, 'minu', { p1: 5, p2: 2 }, 'B')
                    assert.equal(b.body.output, 3)
                    let bg = await call(u, 'group.plus', { p1: 5, p2: 2 }, 'B')
                    assert.deepEqual(bg.body.output, { err: 'can not find function' })
                    assert.deepEqual(calls, ['add', 'minu'])
                })
            })

            it('getFuncs of a restricted token does not narrow the other tokens afterwards', async function() {
                let calls = []
                await withBoot(mode, mkOpt(calls), async function(u) {
                    await call(u, 'getFuncs', undefined, 'A')
                    let c = await call(u, 'minu', { p1: 5, p2: 2 }, 'C')
                    assert.equal(c.body.output, 3)
                    let c2 = await call(u, 'group.plus', { p1: 5, p2: 2 }, 'C')
                    assert.equal(c2.body.output, 10)
                })
            })

            it('filterFuncs gets (token, a copy of all names); in-place changes do not leak to other tokens', async function() {
                let args = []
                let opt = mkOpt([], {
                    filterFuncs: async function(token, funcs) {
                        args.push([token, [...funcs]])
                        if (token === 'M') {
                            funcs.pop()
                        }
                        return funcs
                    },
                })
                await withBoot(mode, opt, async function(u) {
                    let m = await call(u, 'getFuncs', undefined, 'M')
                    assert.deepEqual(m.body.output.funcs, ['add', 'minu'])
                    let n = await call(u, 'getFuncs', undefined, 'N')
                    assert.deepEqual(n.body.output.funcs, ['add', 'minu', 'group.plus'])
                    assert.deepEqual(args, [['M', ['add', 'minu', 'group.plus']], ['N', ['add', 'minu', 'group.plus']]])
                })
            })

            it('no filterFuncs means every token sees all functions', async function() {
                await withBoot(mode, { funcs: mkFuncs([]) }, async function(u) {
                    let r = await call(u, 'getFuncs', undefined, 'whoever')
                    assert.deepEqual(r.body.output.funcs, ['add', 'minu', 'group.plus'])
                })
            })

            it('filterFuncs that rejects or throws answers {err} with reject flag; no call, no unhandled rejection', async function() {
                for (let filterFuncs of [
                    () => Promise.reject(new Error('filter down')),
                    () => {
                        throw new Error('filter down')
                    },
                ]) {
                    let calls = []
                    await withBoot(mode, { funcs: mkFuncs(calls), filterFuncs }, async function(u) {
                        let { result, unhandled } = await collectUnhandled(async function() {
                            return [await call(u, 'getFuncs'), await call(u, 'add', { p1: 1, p2: 2 })]
                        })
                        assert.deepEqual(unhandled, [])
                        for (let r of result) {
                            assert.equal(r.status, 200)
                            assert.deepEqual(r.body.output, { err: 'filter down', name: 'Error' })
                            assert.equal(r.body.reject, true)
                        }
                        assert.deepEqual(calls, [])
                    })
                }
            })

            it('a non-array result is treated as no function at all', async function() {
                for (let v of [undefined, null, 'add', { 0: 'add', length: 1 }, 5, true]) {
                    let calls = []
                    await withBoot(mode, { funcs: mkFuncs(calls), filterFuncs: async () => v }, async function(u) {
                        let g = await call(u, 'getFuncs')
                        assert.deepEqual(g.body.output, { sys: 'sys', funcs: [] }, `result ${JSON.stringify(v)}`)
                        let r = await call(u, 'add', { p1: 1, p2: 2 })
                        assert.deepEqual(r.body.output, { err: 'can not find function' }, `result ${JSON.stringify(v)}`)
                        assert.deepEqual(calls, [])
                    })
                }
            })

            it('names that are not real functions are dropped from the result and can not be called', async function() {
                let calls = []
                let filterFuncs = async () => ['ghost', 'add', 5, null, '', 'constructor', ['add']]
                await withBoot(mode, { funcs: mkFuncs(calls), filterFuncs }, async function(u) {
                    let g = await call(u, 'getFuncs')
                    assert.deepEqual(g.body.output.funcs, ['add'])
                    let r = await call(u, 'ghost', {})
                    assert.deepEqual(r.body.output, { err: 'can not find function' })
                    let r2 = await call(u, 'constructor', {})
                    assert.deepEqual(r2.body.output, { err: 'can not find function' })
                    let r3 = await call(u, 'add', { p1: 1, p2: 1 })
                    assert.equal(r3.body.output, 2)
                    assert.deepEqual(calls, ['add'])
                })
            })

            it('filterFuncs may return a different order and only listed names are callable', async function() {
                let calls = []
                let filterFuncs = async () => ['group.plus', 'add']
                await withBoot(mode, { funcs: mkFuncs(calls), filterFuncs }, async function(u) {
                    let g = await call(u, 'getFuncs')
                    assert.deepEqual(g.body.output.funcs, ['group.plus', 'add'])
                    let r = await call(u, 'minu', { p1: 3, p2: 1 })
                    assert.deepEqual(r.body.output, { err: 'can not find function' })
                    assert.deepEqual(calls, [])
                })
            })

        })

        describe('opt.funcs reading (CH7)', function() {

            it('funcs that is not a plain object means no function (no throw)', async function() {
                for (let funcs of ['abc', 5, ['add'], null, undefined, () => 1, new Map([['add', () => 1]])]) {
                    await withBoot(mode, { funcs }, async function(u) {
                        let g = await call(u, 'getFuncs')
                        assert.deepEqual(g.body.output, { sys: 'sys', funcs: [] })
                        let r = await call(u, '0', {})
                        assert.deepEqual(r.body.output, { err: 'can not find function' })
                    })
                }
            })

            it('only function values are exposed and callable', async function() {
                let funcs = { add: async ({ p1, p2 }) => p1 + p2, n: 1, s: 'x', o: { a: 1 }, nul: null, und: undefined }
                await withBoot(mode, { funcs }, async function(u) {
                    let g = await call(u, 'getFuncs')
                    assert.deepEqual(g.body.output.funcs, ['add'])
                    for (let k of ['n', 's', 'o', 'nul', 'und']) {
                        let r = await call(u, k, {})
                        assert.equal(r.status, 200, k)
                        assert.deepEqual(r.body.output, { err: 'can not find function' }, k)
                    }
                })
            })

            it('the function table is a snapshot taken at construction', async function() {
                let funcs = mkFuncs([])
                await withBoot(mode, { funcs }, async function(u) {
                    funcs.late = async () => 'late'
                    delete funcs.add
                    let g = await call(u, 'getFuncs')
                    assert.deepEqual(g.body.output.funcs, ['add', 'minu', 'group.plus'])
                    let r = await call(u, 'add', { p1: 1, p2: 2 })
                    assert.equal(r.body.output, 3)
                    let l = await call(u, 'late')
                    assert.deepEqual(l.body.output, { err: 'can not find function' })
                })
            })

        })

    })

}


describe('WComorHapiServer(external server only)', function() {

    it('accepts an external Hapi server: route is added to it, the reference is kept, opt is not modified (CH5)', async function() {
        let calls = []
        let host
        let opt
        let snap
        try {
            host = await startHost(function(server) {
                opt = Object.freeze({ serverHapi: server, funcs: mkFuncs(calls) }) //凍結, 若寫回opt即拋錯
                snap = { ...opt }
                new WComorHapiServer(opt)
            })
            assert.deepEqual({ ...opt }, snap)
            assert.equal(opt.serverHapi, host.server)
            let routes = host.server.table().map((r) => `${r.method} ${r.path}`)
            assert.deepEqual(routes, ['post /api'])
            let r = await call(host.url, 'add', { p1: 1, p2: 2 })
            assert.equal(r.body.output, 3)
        }
        finally {
            if (host) {
                await host.stop()
            }
        }
    })

    it('does not create a second hapi server', async function() {
        let fk
        let host
        try {
            host = await startHost(function(server) {
                fk = fakeHapiServer() //自此Hapi.server為替身, 若套件呼叫即被記錄
                new WComorHapiServer({ serverHapi: server, funcs: mkFuncs([]) })
            })
            assert.equal(fk.servers.length, 0)
        }
        finally {
            if (fk) {
                fk.restore()
            }
            if (host) {
                await host.stop()
            }
        }
    })

    it('apiName names the route on the external server', async function() {
        let host
        try {
            host = await startHost(function(server) {
                new WComorHapiServer({ serverHapi: server, apiName: 'rpc', funcs: mkFuncs([]) })
            })
            let routes = host.server.table().map((r) => `${r.method} ${r.path}`)
            assert.deepEqual(routes, ['post /rpc'])
            let r = await call(`${host.server.info.uri}/rpc`, 'add', { p1: 1, p2: 2 })
            assert.equal(r.body.output, 3)
        }
        finally {
            if (host) {
                await host.stop()
            }
        }
    })

    it('an opt key whose getter throws does not break construction; onClientChange then gets the effective settings only', async function() {
        let host
        try {
            //無onClientChange: 不複製opt, 其中一個與本套件無關之鍵之getter拋錯不影響建立與呼叫
            host = await startHost(function(server) {
                new WComorHapiServer({
                    serverHapi: server,
                    funcs: mkFuncs([]),
                    get name() {
                        throw new Error('getter boom')
                    },
                })
            })
            let r = await call(host.url, 'add', { p1: 1, p2: 2 })
            assert.equal(r.body.output, 3)
        }
        finally {
            if (host) {
                await host.stop()
            }
        }

        //無onClientChange: 與本套件無關之鍵之存取器完全不被讀取(不複製opt)
        let reads = 0
        host = undefined
        try {
            host = await startHost(function(server) {
                new WComorHapiServer({
                    serverHapi: server,
                    funcs: mkFuncs([]),
                    get name() {
                        reads++
                        return 'n'
                    },
                })
            })
            assert.equal(reads, 0)
        }
        finally {
            if (host) {
                await host.stop()
            }
        }

        //有onClientChange: 複製失敗時只帶生效之port、apiName、routes
        let events = []
        let done
        let pm = new Promise(function(resolve) {
            done = resolve
        })
        host = undefined
        try {
            host = await startHost(function(server) {
                new WComorHapiServer({
                    serverHapi: server,
                    funcs: mkFuncs([]),
                    get name() {
                        throw new Error('getter boom')
                    },
                    onClientChange: function(clients, o) {
                        events.push({ n: clients.length, keys: Object.keys(o).sort() })
                        if (clients.length === 0) {
                            done()
                        }
                    },
                })
            })
            await call(host.url, 'add', { p1: 1, p2: 2 })
            await Promise.race([pm, new Promise((resolve, reject) => setTimeout(() => reject(new Error('onClientChange end event not fired')), 4000).unref())])
            assert.deepEqual(events, [
                { n: 1, keys: ['apiName', 'port', 'routes'] },
                { n: 0, keys: ['apiName', 'port', 'routes'] },
            ])
        }
        finally {
            if (host) {
                await host.stop()
            }
        }
    })

    it('an invalid port is rejected also when serverHapi is given, and nothing is mounted on that server', function() {
        for (let v of ['abc', 0, 70000, '', false, Infinity, 1.5]) {
            let mounted = []
            let server = { route: (r) => mounted.push(r) }
            assert.throws(function() {
                new WComorHapiServer({ serverHapi: server, port: v, funcs: mkFuncs([]) })
            }, { message: 'invalid opt.port: must be an integer from 1 to 65535' }, `port ${String(v)}`)
            assert.equal(mounted.length, 0, `port ${String(v)}`)
        }
        let ok = []
        new WComorHapiServer({ serverHapi: { route: (r) => ok.push(r) }, port: 8080, funcs: mkFuncs([]) }) //有效之port仍可
        assert.equal(ok.length, 1)
    })

    it('authenticate or filterFuncs given but not a function is rejected also when serverHapi is given, and nothing is mounted on that server', function() {
        for (let key of ['authenticate', 'filterFuncs']) {
            for (let v of ['yes', true, 0, {}, []]) {
                let mounted = []
                let server = { route: (r) => mounted.push(r) }
                assert.throws(function() {
                    new WComorHapiServer({ serverHapi: server, funcs: mkFuncs([]), [key]: v })
                }, { message: `invalid opt.${key}: must be a function` }, `${key} ${String(v)}`)
                assert.equal(mounted.length, 0, `${key} ${String(v)}`)
            }
        }
        let ok = []
        new WComorHapiServer({ serverHapi: { route: (r) => ok.push(r) }, authenticate: async () => true, filterFuncs: async (t, fs) => fs, funcs: mkFuncs([]) }) //函數仍可
        assert.equal(ok.length, 1)
    })

    it('routes is ignored when serverHapi is given: only the api route is added to that server', async function() {
        let host
        try {
            host = await startHost(function(server) {
                new WComorHapiServer({
                    serverHapi: server,
                    funcs: mkFuncs([]),
                    routes: [{ method: 'GET', path: '/extra', handler: () => 'x' }],
                })
            })
            let table = host.server.table().map((r) => `${r.method} ${r.path}`)
            assert.deepEqual(table, ['post /api'])
        }
        finally {
            if (host) {
                await host.stop()
            }
        }
    })

    it('a truthy serverHapi that is not a hapi server is rejected, and no server is started', function() {
        let fk = fakeHapiServer()
        try {
            for (let v of ['x', 5, true, {}, { route: 1 }, [], new Map()]) {
                assert.throws(function() {
                    new WComorHapiServer({ serverHapi: v })
                }, { message: 'invalid opt.serverHapi: must be a hapi server object' }, `serverHapi ${String(v)}`)
            }
            assert.equal(fk.servers.length, 0)
        }
        finally {
            fk.restore()
        }
    })

    it('a falsy serverHapi means the package starts its own server (unchanged)', function() {
        let fk = fakeHapiServer()
        try {
            for (let v of [false, 0, '', null, undefined]) {
                new WComorHapiServer({ serverHapi: v })
            }
            assert.equal(fk.servers.length, 5)
        }
        finally {
            fk.restore()
        }
    })

})


describe('WComorHapiServer(standalone, port and routes via Hapi.server stub)', function() {

    let fk
    beforeEach(function() {
        fk = fakeHapiServer()
    })
    afterEach(function() {
        fk.restore()
    })

    let badPorts = [
        ['abc', 'abc'], ['Infinity', Infinity], ['-Infinity', -Infinity], ['NaN', NaN], ['70000', 70000], ['65536', 65536],
        ['0', 0], ['-1', -1], ['1.5', 1.5], ['empty string', ''], ['blank string', ' '], ['false', false], ['true', true],
        ['object', {}], ['array', [8080]], ['bigint', 8080n], ['hex string', '0x50'], ['string with suffix', '80abc'],
        ['function', () => 8080], ['symbol', Symbol('p')], ['string 8080.5', '8080.5'],
    ]
    for (let [title, port] of badPorts) {
        it(`port ${title} is rejected (not replaced by the default) and no server is started`, function() {
            assert.throws(function() {
                new WComorHapiServer({ port })
            }, { message: 'invalid opt.port: must be an integer from 1 to 65535' })
            assert.equal(fk.servers.length, 0)
        })
    }

    it('a valid port is used as an integer', function() {
        let want = [[1, 1], [65535, 65535], [8081, 8081], ['8082', 8082], [' 8083 ', 8083], ['8084.0', 8084]]
        for (let [v] of want) {
            new WComorHapiServer({ port: v })
        }
        assert.deepEqual(fk.servers.map((s) => s.cfg.port), want.map((w) => w[1]))
        for (let s of fk.servers) {
            assert.equal(typeof s.cfg.port, 'number')
        }
    })

    it('port not given (missing, undefined, null) takes the default 8080; hapi config is unchanged otherwise', function() {
        new WComorHapiServer({})
        new WComorHapiServer({ port: undefined })
        new WComorHapiServer({ port: null })
        assert.deepEqual(fk.servers.map((s) => s.cfg), [
            { port: 8080, routes: { cors: true } },
            { port: 8080, routes: { cors: true } },
            { port: 8080, routes: { cors: true } },
        ])
        assert.ok(fk.servers.every((s) => s.started))
    })

    it('opt not given (undefined, null, no argument) means defaults', function() {
        new WComorHapiServer()
        new WComorHapiServer(undefined)
        new WComorHapiServer(null)
        assert.deepEqual(fk.servers.map((s) => s.cfg.port), [8080, 8080, 8080])
    })

    it('opt that is not a plain object is rejected', function() {
        class Cfg {
            constructor() {
                this.port = 8081
            }
        }
        for (let v of [[], () => {}, new Cfg(), 5, 'abc', true, new Map()]) {
            assert.throws(function() {
                new WComorHapiServer(v)
            }, { message: 'invalid opt: must be a readable object' })
        }
        assert.equal(fk.servers.length, 0)
    })

    it('opt is never written (a frozen opt without port, apiName, routes works)', function() {
        let opt = Object.freeze({ funcs: Object.freeze({}) })
        new WComorHapiServer(opt)
        assert.deepEqual(Object.keys(opt), ['funcs'])
        assert.equal(fk.servers[0].cfg.port, 8080)
    })

    it('default apiName is api; routes: api route first, then each given route in order', function() {
        let r1 = { method: 'GET', path: '/code', handler: () => 'x' }
        let r2 = { method: 'GET', path: '/code2', handler: () => 'y' }
        new WComorHapiServer({ port: 8081, routes: [r1, r2] })
        let s = fk.servers[0]
        assert.equal(s.routes.length, 3)
        assert.equal(s.routes[0].path, '/api')
        assert.equal(s.routes[0].method, 'POST')
        assert.equal(s.routes[1], r1)
        assert.equal(s.routes[2], r2)
    })

    it('apiName gives the route path; an invalid apiName takes the default api', function() {
        new WComorHapiServer({ apiName: 'rpc' })
        for (let v of ['', 123, [], {}, true, false, 0, null]) {
            new WComorHapiServer({ apiName: v })
        }
        let paths = fk.servers.map((s) => s.routes[0].path)
        assert.deepEqual(paths, ['/rpc', ...Array(8).fill('/api')])
    })

    it('routes that is not an array mounts nothing extra', function() {
        for (let v of [{ a: { method: 'GET', path: '/a', handler: () => 1 } }, 'abc', 5, true, null, undefined]) {
            new WComorHapiServer({ routes: v })
        }
        assert.deepEqual(fk.servers.map((s) => s.routes.length), [1, 1, 1, 1, 1, 1])
    })

    it('routes: an empty array mounts nothing extra', function() {
        new WComorHapiServer({ routes: [] })
        assert.equal(fk.servers[0].routes.length, 1)
    })

    it('opt.debug=true reports each invalid optional key (type and default) through opt.funLog without throwing', function() {
        getOptReader.resetWarned() //同一tag與key每行程只警告一次, 先重設
        let msgs = []
        new WComorHapiServer({ debug: true, funLog: (m) => msgs.push(m), apiName: 123, routes: 'x', onClientChange: 5, funcs: 'x' })
        assert.deepEqual(msgs, [
            '[w-comor-hapi WComorHapiServer] invalid opt.apiName: must be a non-empty string, using default \'api\'',
            '[w-comor-hapi WComorHapiServer] invalid opt.routes: must be an array, using default []',
            '[w-comor-hapi WComorHapiServer] invalid opt.onClientChange: must be a function, using default none',
            '[w-comor-hapi WComorHapiServer] invalid opt.funcs: must be a plain object, using default {}',
        ])
        assert.equal(fk.servers[0].routes[0].path, '/api')
    })

    it('without opt.debug an invalid optional key gives no warning', function() {
        getOptReader.resetWarned()
        let msgs = []
        let w = console.warn
        console.warn = (m) => msgs.push(m)
        try {
            new WComorHapiServer({ funLog: (m) => msgs.push(m), apiName: 123 })
        }
        finally {
            console.warn = w
        }
        assert.deepEqual(msgs, [])
    })

    //authenticate與filterFuncs為安全相關之鍵: 給了而非函數即拒(fail-closed), 不視為未給(否則不驗證、不過濾)
    let notFuncs = [
        ['true', true], ['false', false], ['0', 0], ['1', 1], ['NaN', NaN], ['empty string', ''], ['string', 'SECRET-value'],
        ['object', {}], ['array', []], ['String object', Object('f')], ['symbol', Symbol('s')], ['bigint', 1n],
        ['Date', new Date()], ['class instance', new (class Cfg {})()],
    ]
    for (let key of ['authenticate', 'filterFuncs']) {
        for (let [title, v] of notFuncs) {
            it(`${key} ${title} is rejected with a fixed message and no server is started`, function() {
                assert.throws(function() {
                    new WComorHapiServer({ [key]: v })
                }, { message: `invalid opt.${key}: must be a function` })
                assert.equal(fk.servers.length, 0)
            })
        }

        it(`${key} whose getter throws is rejected, the error text is not echoed`, function() {
            let opt = {}
            Object.defineProperty(opt, key, {
                enumerable: true,
                get() {
                    throw new Error('SECRET-getter-text')
                },
            })
            assert.throws(function() {
                new WComorHapiServer(opt)
            }, { message: `invalid opt.${key}: must be a function` })
            assert.equal(fk.servers.length, 0)
        })

        it(`${key} is rejected even with opt.debug=true (no warning and no fallback to the default)`, function() {
            getOptReader.resetWarned()
            let msgs = []
            assert.throws(function() {
                new WComorHapiServer({ debug: true, funLog: (m) => msgs.push(m), [key]: 5 })
            }, { message: `invalid opt.${key}: must be a function` })
            assert.deepEqual(msgs, [])
            assert.equal(fk.servers.length, 0)
        })

        it(`${key}: undefined, null and missing mean not given; any function is accepted`, function() {
            let fns = [function() {}, () => {}, async function() {}, function() {
                return this
            }.bind(null), Object.assign(() => {}, { x: 1 })]
            for (let v of [undefined, null, ...fns]) {
                new WComorHapiServer({ [key]: v })
            }
            new WComorHapiServer({})
            assert.equal(fk.servers.length, 8)
            assert.ok(fk.servers.every((s) => s.started))
        })
    }

})


describe('WComorHapiServer(standalone, start failure is reported, not thrown as an unhandled rejection)', function() {

    let tag = '[w-comor-hapi WComorHapiServer]'
    let info = { fn: 'w-comor-hapi WComorHapiServer', reason: 'start' }
    let secret = 'SECRET-start-text'

    it('a port already in use (real hapi): reported through funLog with type and code only; the process goes on and other servers are unaffected', async function() {
        let busy = await occupyPort()
        let rh = realHapiAtZero(busy.port)
        let sink = mkSink()
        try {
            let { unhandled } = await collectUnhandled(async function() {
                new WComorHapiServer({ port: 8099, funLog: sink.fn, funcs: mkFuncs([]) })
                await sink.waitFor(1)
            })
            assert.deepEqual(unhandled, [])
            assert.deepEqual(sink.msgs, [`${tag} server start failed (Error EADDRINUSE)`])
            assert.deepEqual(sink.infos, [info])
            assert.ok(!sink.msgs[0].includes(String(busy.port)), 'the report must not carry the error message')
        }
        finally {
            rh.restore()
            await rh.stopAll().catch(function() {})
            await busy.close()
        }

        //另一個伺服器照常啟動與服務
        let rh2 = realHapiAtZero()
        try {
            new WComorHapiServer({ port: 8099, funcs: mkFuncs([]) })
            let uri = await rh2.started(0)
            let r = await call(`${uri}/api`, 'add', { p1: 2, p2: 3 })
            assert.equal(r.body.output, 5)
        }
        finally {
            rh2.restore()
            await rh2.stopAll()
        }
    })

    it('without a usable funLog the report goes to console.warn', async function() {
        for (let funLog of [undefined, 5, null, 'x']) {
            let busy = await occupyPort()
            let rh = realHapiAtZero(busy.port)
            let w = mockWarn()
            try {
                let { unhandled } = await collectUnhandled(async function() {
                    new WComorHapiServer({ port: 8099, funLog })
                    await w.waitFor(1)
                })
                assert.deepEqual(unhandled, [], `funLog ${String(funLog)}`)
            }
            finally {
                w.restore()
                rh.restore()
                await rh.stopAll().catch(function() {})
                await busy.close()
            }
            assert.deepEqual(w.msgs, [`${tag} server start failed (Error EADDRINUSE)`], `funLog ${String(funLog)}`)
        }
    })

    it('an invalid route (real hapi): reported with the error type only, no route text', async function() {
        let rh = realHapiAtZero()
        let sink = mkSink()
        try {
            let { unhandled } = await collectUnhandled(async function() {
                new WComorHapiServer({ port: 8099, funLog: sink.fn, routes: [{ method: 'GET' }] })
                await sink.waitFor(1)
            })
            assert.deepEqual(unhandled, [])
            assert.deepEqual(sink.msgs, [`${tag} server start failed (Error)`])
            assert.deepEqual(sink.infos, [info])
        }
        finally {
            rh.restore()
            await rh.stopAll().catch(function() {})
        }
    })

    let causes = [
        ['hapi.server throws a TypeError', { createError: new TypeError(secret) }, '(TypeError)'],
        ['start() rejects with an Error that has a code', { startError: Object.assign(new Error(secret), { code: 'EACCES' }) }, '(Error EACCES)'],
        ['start() rejects with a string', { startError: secret }, '(string)'],
        ['start() rejects with a plain object', { startError: { message: secret } }, '(object)'],
        ['start() rejects with null', { startError: null }, '(null)'],
    ]
    for (let [title, cfg, want] of causes) {
        it(`${title}: the report holds the fixed wording and the safe summary ${want}`, async function() {
            let fk = fakeHapiServer(cfg)
            let sink = mkSink()
            try {
                let { unhandled } = await collectUnhandled(async function() {
                    new WComorHapiServer({ funLog: sink.fn })
                    await sink.waitFor(1)
                })
                assert.deepEqual(unhandled, [])
            }
            finally {
                fk.restore()
            }
            assert.deepEqual(sink.msgs, [`${tag} server start failed ${want}`])
            assert.ok(!sink.msgs[0].includes(secret), 'the report must not carry the error message')
        })
    }

    it('a funLog that throws or rejects does not raise an unhandled rejection', async function() {
        for (let mk of [(f) => function(m, i) {
            f(m, i)
            throw new Error(secret)
        }, (f) => async function(m, i) {
            f(m, i)
            throw new Error(secret)
        }]) {
            let fk = fakeHapiServer({ startError: new Error(secret) })
            let sink = mkSink()
            try {
                let { unhandled } = await collectUnhandled(async function() {
                    new WComorHapiServer({ funLog: mk(sink.fn) })
                    await sink.waitFor(1)
                })
                assert.deepEqual(unhandled, [])
            }
            finally {
                fk.restore()
            }
            assert.equal(sink.msgs.length, 1)
        }
    })

    it('a successful start reports nothing', async function() {
        let fk = fakeHapiServer()
        let sink = mkSink()
        let w = mockWarn()
        try {
            let { unhandled } = await collectUnhandled(async function() {
                new WComorHapiServer({ funLog: sink.fn })
                await tick()
                await tick()
            })
            assert.deepEqual(unhandled, [])
        }
        finally {
            w.restore()
            fk.restore()
        }
        assert.ok(fk.servers[0].started)
        assert.deepEqual(sink.msgs, [])
        assert.deepEqual(w.msgs, [])
    })

})


describe('WComorHapiServer(standalone, real Hapi on port 0)', function() {

    it('starts its own server and serves calls; the given port is passed to hapi', async function() {
        let rh = realHapiAtZero()
        try {
            new WComorHapiServer({ port: '8098', funcs: mkFuncs([]) })
            rh.restore()
            let uri = await rh.started(0)
            assert.equal(rh.servers[0].cfg.port, 8098)
            let r = await call(`${uri}/api`, 'add', { p1: 2, p2: 3 })
            assert.equal(r.body.output, 5)
        }
        finally {
            rh.restore()
            await rh.stopAll()
        }
    })

})


//settled, 有界等待pm之落定, 回傳{ ok, v }(成功)或{ ok: false, e }(拒絕); 逾時即回{ hang: true }(不懸置)
function settled(pm, ms = 3000) {
    let t
    return Promise.race([
        pm.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })),
        new Promise(function(resolve) {
            t = setTimeout(() => resolve({ hang: true }), ms)
        }),
    ]).finally(() => clearTimeout(t))
}


//withWo, 以外部hapi伺服器掛載funcs, 並以真實使用者端(token 'tk')取得操作物件
async function withWo(funcs, fn) {
    let host = await startHost(function(server) {
        new WComorHapiServer({ serverHapi: server, funcs })
    })
    try {
        let wo = await new WComorHapiClient({ url: host.url, token: 'tk' })
        await fn(wo, host.url)
    }
    finally {
        await host.stop()
    }
}


describe('WComorHapiServer + WComorHapiClient (real HTTP): error replies through cvErr', function() {

    //各案: [標題, 函數, 使用者端之拒絕值]
    let cases = [
        ['a thrown function: [Function], not its source', () => Promise.reject(function secretSource() {
            return 'SECRET-SOURCE'
        }), { err: '[Function]' }],
        ['a message holding credentials: masked', () => Promise.reject(new Error('connect mongodb://user:pa55word@db.local/x')), { err: 'connect mongodb://***@db.local/x', name: 'Error' }],
        ['a non-Error object with a string message: only the message', () => Promise.reject({ message: 'm', code: 'E1' }), { err: 'm' }],
        ['an Error with an empty string code: no code', () => Promise.reject(Object.assign(new Error('m'), { code: '' })), { err: 'm', name: 'Error' }],
        ['an Error with a NaN code: no code', () => Promise.reject(Object.assign(new Error('m'), { code: NaN })), { err: 'm', name: 'Error' }],
        ['an Error with an Infinity code: no code', () => Promise.reject(Object.assign(new Error('m'), { code: -Infinity })), { err: 'm', name: 'Error' }],
        ['an Error from another realm: an error, with name', () => Promise.reject(vm.runInNewContext('new RangeError("other realm")')), { err: 'other realm', name: 'RangeError' }],
        ['an Error: unchanged', () => Promise.reject(Object.assign(new Error('boom'), { code: 'E_X' })), { err: 'boom', name: 'Error', code: 'E_X' }],
        ['a string: unchanged', () => Promise.reject('plain'), { err: 'plain' }],
        ['a plain object: unchanged', () => Promise.reject({ a: 1 }), { err: '{"a":1}' }],
        ['undefined: unchanged', () => Promise.reject(), { err: 'undefined' }],
        ['null: unchanged', () => Promise.reject(null), { err: 'null' }],
    ]
    for (let [title, fn, expected] of cases) {
        it(`the client rejects — ${title}`, async function() {
            await withWo({ bad: fn, add: async ({ p1, p2 }) => p1 + p2 }, async function(wo, url) {
                let r = await settled(wo.bad({}))
                assert.deepEqual(r, { ok: false, e: expected })
                assertCleanReply((await call(url, 'bad')).text)
                assert.equal(await wo.add({ p1: 1, p2: 2 }), 3)
            })
        })
    }

    for (let [title, fn] of UNSENDABLE) {
        it(`the client rejects (no hang) when the output is a ${title}`, async function() {
            await withWo({ out: fn, add: async ({ p1, p2 }) => p1 + p2 }, async function(wo) {
                let r = await settled(wo.out({}))
                assert.deepEqual(r, { ok: false, e: { err: MSG_SERIALIZE } })
                assert.equal(await wo.add({ p1: 1, p2: 2 }), 3)
            })
        })
    }

    for (let [title, fn, expected] of SENDABLE) {
        it(`the client resolves as before when the output is ${title}`, async function() {
            await withWo({ out: fn }, async function(wo) {
                let r = await settled(wo.out({}))
                assert.deepEqual(r, { ok: true, v: expected === NO_OUTPUT ? undefined : expected })
            })
        })
    }

})


describe('WComorHapiClient opt.token (real HTTP)', function() {

    let MSG_TOKEN = 'invalid opt.token: must be a non-empty well-formed string'
    let MSG_OPT = 'invalid opt: must be a readable object'

    //withSeen, 伺服器記錄收到之請求數與authenticate收到之token
    async function withSeen(fn) {
        let seen = { requests: 0, tokens: [] }
        let host = await startHost(function(server) {
            server.ext('onRequest', function(req, h) {
                seen.requests += 1
                return h.continue
            })
            new WComorHapiServer({
                serverHapi: server,
                funcs: { add: async ({ p1, p2 }) => p1 + p2 },
                authenticate: (t) => {
                    seen.tokens.push(t)
                    return true
                },
            })
        })
        try {
            await fn(host.url, seen)
        }
        finally {
            await host.stop()
        }
    }

    for (let [title, token, want] of [
        ['not given', undefined, '*'],
        ['null', null, '*'],
        ['a token', 'tk', 'tk'],
        ['a token with non-ASCII, spaces and an emoji', ' 中文 token 😀 ', ' 中文 token 😀 '],
    ]) {
        it(`token ${title} is sent as ${JSON.stringify(want)}`, async function() {
            await withSeen(async function(url, seen) {
                let opt = token === undefined ? { url } : { url, token }
                let wo = await new WComorHapiClient(opt)
                assert.equal(await wo.add({ p1: 1, p2: 2 }), 3)
                assert.deepEqual(seen.tokens, [want, want])
            })
        })
    }

    for (let [title, make] of [['undefined', () => new WComorHapiClient(undefined)], ['null', () => new WComorHapiClient(null)], ['not given', () => new WComorHapiClient()]]) {
        it(`opt ${title} takes the defaults ('http://localhost:8080/api', '*')`, async function() {
            await withSeen(async function(url, seen) {
                //把使用者端送往預設網址之請求改送到本測試之伺服器(port 0), 仍為真實HTTP
                let asked = []
                let id = axios.interceptors.request.use(function(config) {
                    asked.push(config.url)
                    config.url = url
                    return config
                })
                try {
                    let wo = await make()
                    assert.equal(await wo.add({ p1: 1, p2: 2 }), 3)
                }
                finally {
                    axios.interceptors.request.eject(id)
                }
                assert.deepEqual(asked, ['http://localhost:8080/api', 'http://localhost:8080/api'])
                assert.deepEqual(seen.tokens, ['*', '*'])
            })
        })
    }

    for (let [title, token] of [
        ['an empty string', ''],
        ['a number', 5],
        ['zero', 0],
        ['a boolean', true],
        ['false', false],
        ['an object', { toString: () => 'SECRET-SOURCE' }],
        ['an array', ['SECRET-SOURCE']],
        ['a function', () => 'SECRET-SOURCE'],
        ['a lone high surrogate', 'SECRET\uD800'],
        ['a lone low surrogate', '\uDC00SECRET'],
    ]) {
        it(`token ${title} rejects the constructor and sends nothing`, async function() {
            await withSeen(async function(url, seen) {
                let { result, unhandled } = await collectUnhandled(function() {
                    return settled(new WComorHapiClient({ url, token }))
                })
                assert.deepEqual(unhandled, [])
                assert.equal(result.ok, false)
                assert.ok(result.e instanceof Error)
                assert.equal(result.e.message, MSG_TOKEN)
                assert.equal(seen.requests, 0)
                assert.deepEqual(seen.tokens, [])
            })
        })
    }

    it('token read through an accessor that throws rejects the constructor, without echoing the accessor error', async function() {
        await withSeen(async function(url, seen) {
            let opt = {
                url,
                get token() {
                    throw new Error('SECRET-SOURCE')
                },
            }
            let r = await settled(new WComorHapiClient(opt))
            assert.equal(r.e.message, MSG_TOKEN)
            assert.equal(seen.requests, 0)
        })
    })

    for (let [title, opt] of [
        ['an array', ['tk']],
        ['a number', 5],
        ['a string', 'tk'],
        ['a boolean', true],
        ['a Map', new Map([['token', 'tk']])],
        ['a class instance', new (class Cfg {})()],
        ['a function', () => 'tk'],
        ['a revoked proxy', (() => {
            let { proxy, revoke } = Proxy.revocable({}, {})
            revoke()
            return proxy
        })()],
    ]) {
        it(`opt given as ${title} rejects the constructor and sends nothing`, async function() {
            await withSeen(async function(url, seen) {
                let asked = []
                let id = axios.interceptors.request.use(function(config) {
                    asked.push(config.url)
                    config.url = url //若誤取預設而送出, 改送到本測試之伺服器, 不碰本機之8080
                    return config
                })
                let r
                try {
                    let c = await collectUnhandled(function() {
                        return settled(new WComorHapiClient(opt))
                    })
                    assert.deepEqual(c.unhandled, [])
                    r = c.result
                }
                finally {
                    axios.interceptors.request.eject(id)
                }
                assert.equal(r.ok, false)
                assert.equal(r.e.message, MSG_OPT)
                assert.deepEqual(asked, [])
                assert.equal(seen.requests, 0)
            })
        })
    }

    it('an invalid token is rejected also with opt.debug=true (no warning and no fallback to the default)', async function() {
        await withSeen(async function(url, seen) {
            getOptReader.resetWarned()
            let msgs = []
            let r = await settled(new WComorHapiClient({ url, token: 5, debug: true, funLog: (m) => msgs.push(m) }))
            assert.equal(r.e.message, MSG_TOKEN)
            assert.deepEqual(msgs, [])
            assert.equal(seen.requests, 0)
        })
    })

})


describe('WComorHapiServer + WComorHapiClient (real HTTP)', function() {

    it('client resolves results, and rejects with {err} when the server function rejects', async function() {
        let funcs = {
            add: async ({ p1, p2 }) => p1 + p2,
            fail: async () => {
                throw Object.assign(new Error('nope'), { code: 'E_NOPE' })
            },
            failStr: () => Promise.reject('plain'),
        }
        let host = await startHost(function(server) {
            new WComorHapiServer({ serverHapi: server, funcs })
        })
        try {
            let wo = await new WComorHapiClient({ url: host.url, token: 'tk' })
            assert.equal(await wo.add({ p1: 1, p2: 2 }), 3)
            let e1 = await wo.fail({}).then(() => null, (err) => err)
            assert.deepEqual(e1, { err: 'nope', name: 'Error', code: 'E_NOPE' })
            let e2 = await wo.failStr({}).then(() => null, (err) => err)
            assert.deepEqual(e2, { err: 'plain' })
            assert.equal(await wo.add({ p1: 5, p2: 5 }), 10)
        }
        finally {
            await host.stop()
        }
    })

})

