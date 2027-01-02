import assert from 'node:assert/strict'
import { mock } from 'node:test'
import { inspect } from 'node:util'
import axios from 'axios'
import attempt from 'lodash-es/attempt.js'
import isError from 'lodash-es/isError.js'
import toPath from 'lodash-es/toPath.js'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { DISCONNECTED, remoteErr, errOf, tick, until, settled, withBoot, collectUnhandled, occupyPort } from './tools/hapiHelper.mjs'
import { getOwn, bindInChild } from './tools/bindHelper.mjs'
import { takeBlocked, useNetGuard } from './tools/netGuard.mjs'


//本檔驗使用端之連線目標、取得名單失敗之通知與重試、關閉、送出與錯誤; 標[real HTTP]者以真實伺服器(127.0.0.1, port 0)與axios之http、fetch兩種adapter執行, 其餘以自訂adapter攔截
//重試之1000ms以mock.timers推進, 不實際等待
useNetGuard()


let ADAPTERS = ['http', 'fetch']
let DENIED = remoteErr('can not authenticate token')
let NOTFOUND = remoteErr('can not find function')
let NOTOURS = remoteErr() //不是本套件伺服器之回覆
let FAILCONN = DISCONNECTED


//connErr, 模擬連線失敗之錯誤: axios於請求已建立而連線失敗時帶有request
function connErr() {
    return Object.assign(new Error('down'), { request: {} })
}


//httpErr, 模擬HTTP失敗之錯誤
function httpErr(status, data) {
    return Object.assign(new Error('http'), { request: {}, response: { status, data } })
}


//list, 名單之回覆
function list(funcs) {
    return { output: { sys: 'sys', funcs } }
}


//perms, 陣列之全部排列
function perms(a) {
    return a.length <= 1 ? [a] : a.flatMap((v, i) => perms(a.toSpliced(i, 1)).map((p) => [v, ...p]))
}


//hang
function hang() {
    return new Promise(() => {})
}


//useAdapter, 以自訂adapter攔截請求: handler(data, n)回傳回應之本文, 拋錯者即adapter之reject值; 回傳逐筆記錄
function useAdapter(handler) {
    let reqs = []
    axios.defaults.adapter = async function(config) {
        let data = JSON.parse(config.data)
        reqs.push({ data, config })
        let r = await handler(data, reqs.length)
        return { data: r, status: 200, statusText: 'OK', headers: {}, config, request: {} }
    }
    return reqs
}


//countAdapter, 用axios內建之adapter實際送出, 只計次
function countAdapter(name) {
    let st = { n: 0 }
    axios.defaults.adapter = function(config) {
        st.n += 1
        return axios.getAdapter(name, config)(config)
    }
    return st
}


//withDefaults, 於fn期間改寫axios.defaults之鍵, 結束後還原
async function withDefaults(o, fn) {
    let had = Object.keys(o).map((k) => [k, Object.hasOwn(axios.defaults, k), axios.defaults[k]])
    Object.assign(axios.defaults, o)
    try {
        await fn()
    }
    finally {
        for (let [k, b, v] of had) {
            if (b) {
                axios.defaults[k] = v
            }
            else {
                delete axios.defaults[k]
            }
        }
    }
}


//settle, 讓出事件迴圈n次, 供否定斷言之前讓網路事件送達
async function settle(n = 30) {
    for (let i = 0; i < n; i++) {
        await tick()
    }
}


//mkClient, 建立使用端並記錄回呼次數與建構Promise之落定; errs為opt.error所收之值經errOf者
function mkClient(opt = {}) {
    let st = { errs: [], reconns: 0, state: 'pending', value: undefined }
    st.pm = new WComorHapiClient({
        url: 'http://127.0.0.1:9/api',
        token: 'tk',
        error: (e) => st.errs.push(errOf(e)),
        reconn: () => {
            st.reconns += 1
        },
        ...opt,
    })
    st.pm.then((v) => {
        st.state = 'resolved'
        st.value = v
    }, (e) => {
        st.state = 'rejected'
        st.value = e
    })
    return st
}


//caught, 取得拒絕值, 未拒絕者為標記
function caught(pm) {
    return pm.then((v) => ({ resolved: v }), (e) => e)
}


describe('WComorHapiClient guard', function() {

    let adapter0
    let timers
    beforeEach(function() {
        adapter0 = axios.defaults.adapter
        mock.timers.enable({ apis: ['setTimeout'] })
        timers = []
        let set0 = globalThis.setTimeout
        globalThis.setTimeout = function(f, ms, ...rest) {
            if (ms === 1000) {
                timers.push(ms)
            }
            return set0(f, ms, ...rest)
        }
    })
    afterEach(function() {
        mock.timers.reset()
        axios.defaults.adapter = adapter0
        axios.interceptors.request.clear()
        axios.interceptors.response.clear()
    })

    describe('opt.url', function() {

        let badUrls = [
            ['empty string', ''], ['0', 0], ['123', 123], ['true', true], ['{}', {}], ['[]', []],
            ['a function', () => 'http://127.0.0.1:9/api'], ['a symbol', Symbol('u')], ['a String object', new String('http://127.0.0.1:9/api')], //eslint-disable-line no-new-wrappers
        ]

        //refusedUrl, 建構以固定訊息reject, 不送出、不起計時器、不呼叫回呼、不讀其餘之鍵
        async function refusedUrl(opt, message) {
            let reqs = useAdapter(() => list([]))
            let reads = []
            let o = {}
            for (let k of ['error', 'reconn', 'debug', 'funLog']) {
                Object.defineProperty(o, k, {
                    enumerable: true,
                    get() {
                        reads.push(k)
                        return k === 'debug' ? undefined : () => reads.push(`call ${k}`)
                    },
                })
            }
            Object.defineProperties(o, Object.getOwnPropertyDescriptors(opt))
            let pm = null
            assert.doesNotThrow(() => {
                pm = new WComorHapiClient(o)
            })
            let e = await caught(pm)
            assert.ok(e instanceof Error)
            assert.equal(e.message, message)
            mock.timers.tick(60000)
            await settle(5)
            assert.deepEqual(reqs, [])
            assert.deepEqual(timers, [])
            assert.deepEqual(reads.filter((k) => k !== 'debug' && k !== 'funLog'), []) //debug與funLog由讀取器自己讀取
            assert.ok(!reads.some((k) => k.startsWith('call ')))
        }

        for (let [title, url] of badUrls) {
            it(`${title} is refused: nothing is sent, no timer, no callback`, async function() {
                await refusedUrl({ url }, 'invalid opt.url: must be a non-empty string')
            })
        }

        it('an accessor that throws is refused without its text', async function() {
            await refusedUrl({
                get url() {
                    throw new Error('SECRET-getter-text')
                },
            }, 'invalid opt.url: must be a non-empty string')
        })

        it('token and url both invalid: the token message', async function() {
            await refusedUrl({ url: '', token: '' }, 'invalid opt.token: must be a non-empty well-formed string')
        })

        //帶使用者名稱或密碼者axios會改送Basic認證而刪去token, 故於建構時即拒; 訊息不含網址
        let withUserInfo = ['http://u:p@127.0.0.1:9/api', 'http://u@127.0.0.1:9/api', 'http://:p@127.0.0.1:9/api', '//u:p@127.0.0.1:9/api', '\\\\u:p@127.0.0.1:9\\api', 'ftp://u:p@127.0.0.1/x']
        for (let url of withUserInfo) {
            it(`${JSON.stringify(url)} carries a user name or a password: refused`, async function() {
                await refusedUrl({ url }, 'invalid opt.url: must not contain a username or password')
            })
        }

        it('an @ outside the user part of the url is no user name', async function() {
            for (let url of ['http://127.0.0.1:9/api?mail=a:b@c', 'http://127.0.0.1:9/@a:b/api', '/api?mail=a:b@c', 'http://@127.0.0.1:9/api']) {
                let reqs = useAdapter(() => list(['add']))
                assert.equal(typeof (await mkClient({ url }).pm).add, 'function', url)
                assert.deepEqual(reqs.map((v) => v.config.url), [url])
            }
        })

        //去頭尾空白後沒有內容, 或仍含空白、控制字元或格式字元者, 於建構時即拒: 網址之解析會默默移除定位與換行、主機內之格式字元, 所連者即為另一個名稱
        let blanks = [
            ' ', '\t\r\n', '\u00a0\ufeff', 'not a url', 'http://a\0b/', 'http://127.0.0.1:9/api\0', 'http://127.0.\n0.1:9/api', 'ht\ttp://127.0.0.1:9/api', 'http://127.0.0.1:9/a\rpi',
            'http://127.0.0.1:9/a pi', 'http://127.0.0.1:9/api?q=a b', 'http://127.0.0.1:9/api#\u3000x', '/a\npi', '/a pi', 'a\tpi', '/api\u0085x', '/a\u2028pi', '\\\\127.0.0.1\n:9\\api', 'http://u:p@127.0.0.1 :9/api',

            //看不見之格式字元: 主機、路徑、查詢, 絕對與相對, 頭尾(不屬頭尾空白)
            ...['\u200b', '\u00ad', '\u2060', '\u200d', '\u202e'].flatMap((v) => [`http://127.0.0${v}.1:9/api`, `http://127.0.0.1:9/a${v}pi`, `http://127.0.0.1:9/api?q=a${v}`, `/a${v}pi`, `${v}api`]),
        ]
        for (let url of blanks) {
            it(`${JSON.stringify(url)} is empty after trimming, or still has a blank, a control or a format character: refused`, async function() {
                await refusedUrl({ url }, 'invalid opt.url: can not create a connection')
            })
        }

        it('blanks around the url are removed, absolute or relative; percent-encoded ones inside are kept', async function() {
            let rows = [
                [' http://127.0.0.1:9/api\n', 'http://127.0.0.1:9/api'],
                ['\u00a0\t/api\r\n', '/api'],
                [' api', 'api'],
                ['http://127.0.0.1:9/a%20b?q=%0a', 'http://127.0.0.1:9/a%20b?q=%0a'],
            ]
            for (let [url, want] of rows) {
                let reqs = useAdapter((d) => (d.func === 'getFuncs' ? list(['add']) : { output: 1 }))
                assert.equal(await (await mkClient({ url }).pm).add(), 1, want)
                assert.deepEqual(reqs.map((v) => v.config.url), [want, want])
            }
        })

        let unusable = ['not-a-url', '/api', 'http://127.0.0.1:99999/api', 'http:127.0.0.1:9/api', 'ftp://127.0.0.1/x', 'ws://127.0.0.1:9/api']
        for (let name of ADAPTERS) {
            for (let url of unusable) {
                it(`[real ${name} adapter] ${JSON.stringify(url)} can not be used: rejected once, no opt.error, no retry`, async function() {
                    let st = countAdapter(name)
                    let c = mkClient({ url })
                    await until(() => c.state !== 'pending')
                    assert.equal(c.state, 'rejected')
                    assert.ok(c.value instanceof Error)
                    assert.equal(c.value.message, 'invalid opt.url: can not create a connection')
                    mock.timers.tick(60000)
                    await settle()
                    assert.equal(st.n, 1)
                    assert.deepEqual(c.errs, [])
                    assert.equal(c.reconns, 0)
                    assert.deepEqual(timers, [])
                })
            }
        }

        for (let name of ADAPTERS) {
            it(`[real ${name} adapter] a refused connection is retried every second and stays pending`, async function() {
                let busy = await occupyPort()
                await busy.close() //取得一個沒有人監聽之埠
                let st = countAdapter(name)
                let c = mkClient({ url: `http://127.0.0.1:${busy.port}/api` })
                for (let i = 1; i <= 3; i++) {
                    await until(() => c.errs.length === i)
                    await settle(5)
                    assert.equal(st.n, i)
                    mock.timers.tick(1000)
                    assert.equal(c.reconns, i)
                }
                await until(() => c.errs.length === 4)
                assert.deepEqual(c.errs, Array(4).fill(FAILCONN))
                assert.equal(c.state, 'pending')
                await c.pm.close()
            })
        }

        it('only the first attempt judges the url: a later attempt whose url can not be used is reported and retried', async function() {
            let reqs = useAdapter((d, n) => {
                if (n <= 2) {
                    throw connErr()
                }
                return list([])
            })
            axios.interceptors.request.use((cfg) => ({ ...cfg, url: reqs.length === 1 ? 'not a url' : cfg.url }))
            let c = mkClient()
            await until(() => c.errs.length === 1)
            mock.timers.tick(1000)
            await until(() => c.errs.length === 2)
            assert.deepEqual(c.errs, [FAILCONN, FAILCONN])
            assert.equal(c.state, 'pending')
            mock.timers.tick(1000)
            await until(() => c.state === 'resolved')
            assert.deepEqual(reqs.map((v) => v.config.url), ['http://127.0.0.1:9/api', 'not a url', 'http://127.0.0.1:9/api'])
        })

        //judge, 首次連線以adapter之錯誤err失敗後之狀態
        async function judge(opt, err) {
            useAdapter(() => Promise.reject(err))
            let c = mkClient(opt)
            await settle()
            assert.deepEqual(c.errs, c.state === 'pending' ? [FAILCONN] : [])
            if (c.state === 'rejected') {
                assert.equal(c.value.message, 'invalid opt.url: can not create a connection')
            }
            await c.pm.close()
            return c.state
        }

        it('whether a url is invalid follows the url alone, never the shape of the error', async function() {
            let errs = [
                new Error('x'),
                'text',
                undefined,
                Object.assign(new Error('x'), { request: {} }),
                Object.assign(new Error('x'), { response: { status: 500 } }),
            ]
            for (let i = 0; i < errs.length; i++) {
                assert.equal(await judge({ url: 'http://127.0.0.1:9/api' }, errs[i]), 'pending', `row ${i}`)
                assert.equal(await judge({ url: 'HTTPS://127.0.0.1:9/api' }, errs[i]), 'pending', `row ${i}`)
                assert.equal(await judge({ url: 'app://host/api' }, errs[i]), 'rejected', `row ${i}`)
                assert.equal(await judge({ url: '/api' }, errs[i]), 'rejected', `row ${i}`)
            }
        })

        it('an adapter that answers is used whatever the url is', async function() {
            for (let url of ['app://host/api', '/api', 'not-a-url']) {
                useAdapter(() => list(['add']))
                assert.equal(typeof (await mkClient({ url }).pm).add, 'function', url)
            }
        })

        it('the url that is judged is the one axios sends to: baseURL, allowAbsoluteUrls and interceptors included', async function() {
            let rows = [
                [{ baseURL: 'http://127.0.0.1:9' }, '/api', null, 'pending'],
                [{ baseURL: 'ftp://127.0.0.1:9' }, '/api', null, 'rejected'],
                [{ baseURL: 'ftp://127.0.0.1:9' }, 'http://127.0.0.1:9/api', null, 'pending'],
                [{ baseURL: 'ftp://127.0.0.1:9', allowAbsoluteUrls: false }, 'http://127.0.0.1:9/api', null, 'rejected'],
                [{ baseURL: 'ftp://127.0.0.1:9' }, 'http://127.0.0.1:9/api', (cfg) => ({ ...cfg, allowAbsoluteUrls: false }), 'rejected'],
                [{ allowAbsoluteUrls: false }, 'http://127.0.0.1:9/api', null, 'pending'], //沒有baseURL可接, 仍為原網址
                [{}, '/api', (cfg) => ({ ...cfg, baseURL: 'http://127.0.0.1:9' }), 'pending'],
                [{}, '/api', (cfg) => ({ ...cfg, url: 'http://127.0.0.1:9/api' }), 'pending'],
                [{ baseURL: 'http://127.0.0.1:9' }, '/api', (cfg) => ({ ...cfg, baseURL: undefined }), 'rejected'],
                [{
                    params: { a: 1 },
                    paramsSerializer: {
                        serialize: () => {
                            throw new Error('serialize')
                        },
                    },
                }, 'http://127.0.0.1:9/api', null, 'pending'], //查詢參數有誤不是網址無效
            ]
            for (let i = 0; i < rows.length; i++) {
                let [defaults, url, inter, want] = rows[i]
                axios.interceptors.request.clear()
                if (inter) {
                    axios.interceptors.request.use(inter)
                }
                await withDefaults(defaults, async function() {
                    assert.equal(await judge({ url }, new Error('x')), want, `row ${i}`)
                })
            }
        })

        it('in a page a relative url is judged against the address of the page', async function() {
            let rows = [
                [{ document: { baseURI: 'https://127.0.0.1/app/' } }, 'pending'],
                [{ location: { href: 'http://127.0.0.1/worker.js' } }, 'pending'], //Web Worker沒有document
                [{ document: { baseURI: 'http://127.0.0.1/base/' }, location: { href: 'about:srcdoc' } }, 'pending'],
                [{ document: { baseURI: 'file:///x/web.html' }, location: { href: 'file:///x/web.html' } }, 'rejected'],
                [{}, 'rejected'],
            ]
            for (let i = 0; i < rows.length; i++) {
                let [page, want] = rows[i]
                Object.assign(globalThis, page)
                try {
                    assert.equal(await judge({ url: '/api' }, new Error('x')), want, `row ${i}`)
                }
                finally {
                    for (let k of Object.keys(page)) {
                        delete globalThis[k]
                    }
                }
            }
            assert.deepEqual([typeof document, typeof location], ['undefined', 'undefined'])
        })

        it('without opt.error a request that can not be made still rejects, and a lost connection is still retried', async function() {
            let reqs = useAdapter((d, n) => {
                if (n === 1) {
                    throw connErr()
                }
                return list(['add'])
            })
            let pm = new WComorHapiClient({ url: 'http://127.0.0.1:9/api' })
            await until(() => timers.length === 1)
            mock.timers.tick(1000)
            assert.equal(typeof (await pm).add, 'function')
            assert.equal(reqs.length, 2)
        })

    })

    describe('interceptors on the shared axios never turn a good url into an invalid one', function() {

        let inters = {
            'request interceptor throws': () => axios.interceptors.request.use(() => {
                throw new Error('no login yet')
            }),
            'response interceptor hands over the body only': () => axios.interceptors.response.use((v) => v, (e) => Promise.reject(e.response ? e.response.data : e)),
            'response interceptor throws a new Error': () => axios.interceptors.response.use((v) => v, () => Promise.reject(new Error('try later'))),
            'response interceptor breaks itself': () => axios.interceptors.response.use((v) => v, (e) => Promise.reject(e.response.status.x.y)),
        }

        //twice, 每次嘗試恰通知一次want, 並照舊每秒重試
        async function twice(url, want = FAILCONN) {
            let c = mkClient({ url })
            for (let i = 1; i <= 2; i++) {
                await until(() => c.errs.length === i)
                await settle(5)
                assert.deepEqual(c.errs, Array(i).fill(want))
                assert.equal(timers.length, i)
                mock.timers.tick(1000)
            }
            assert.equal(c.state, 'pending')
            await c.pm.close()
        }

        for (let [title, install] of Object.entries(inters)) {
            for (let name of ADAPTERS) {
                it(`${title} x {refused connection, refused token} [real HTTP, ${name}]`, async function() {
                    axios.defaults.adapter = name
                    install()
                    let busy = await occupyPort()
                    await busy.close()
                    await twice(`http://127.0.0.1:${busy.port}/api`)
                    timers.length = 0
                    await withBoot('external', { authenticate: () => false }, (url) => twice(url))
                })
            }
        }

        //好網址而請求於adapter內未能建立者: 錯誤沒有request亦沒有response, 皆為連線失敗
        let unbuilt = {
            'axios.defaults.maxBodyLength is too small': (fn) => withDefaults({ maxBodyLength: 5 }, fn),
            'an interceptor adds a header whose name is invalid': async (fn) => {
                axios.interceptors.request.use((cfg) => {
                    cfg.headers['bad name'] = 'x'
                    return cfg
                })
                await fn()
            },
            'the environment gives an invalid proxy': async (fn) => {
                let env0 = Object.fromEntries(['http_proxy', 'no_proxy'].map((k) => [k, process.env[k]]))
                process.env.http_proxy = 'http://bad host:1'
                process.env.no_proxy = ''
                try {
                    await fn()
                }
                finally {
                    for (let [k, v] of Object.entries(env0)) {
                        if (v === undefined) {
                            delete process.env[k]
                        }
                        else {
                            process.env[k] = v
                        }
                    }
                }
            },
        }
        for (let [title, install] of Object.entries(unbuilt)) {
            for (let name of ADAPTERS) {
                it(`${title} [real ${name} adapter]`, async function() {
                    let busy = await occupyPort()
                    await busy.close()
                    let errs = []
                    axios.defaults.adapter = (config) => axios.getAdapter(name, config)(config).catch((err) => {
                        errs.push(err)
                        throw err
                    })
                    await install(() => twice(`http://127.0.0.1:${busy.port}/api`))
                    assert.ok(errs.length >= 2)
                    if (name === 'http') { //前提: 請求確實沒有建立, 錯誤與網址無效者同形; fetch不讀代理之環境變數
                        assert.deepEqual(errs.map((e) => [e instanceof Error, e.request ?? null, e.response ?? null]), errs.map(() => [true, null, null]))
                    }
                })
            }
        }

        it('an adapter of the page that reports a lost connection without request', async function() {
            useAdapter(() => Promise.reject(new Error('offline')))
            await twice('http://127.0.0.1:9/api')
        })

        for (let title of ['response interceptor hands over the body only', 'no interceptor']) {
            it(`HTTP 200 with a null body (${title}) is a reply of another server, retried`, async function() {
                useAdapter(() => null)
                if (inters[title]) {
                    inters[title]()
                }
                await twice('http://127.0.0.1:9/api', NOTOURS)
            })
        }

    })

    describe('the token and the body that are sent are always the ones of this package', function() {

        //edit, 請求攔截器改寫設定
        let edit = (f) => async (fn) => {
            axios.interceptors.request.use((cfg) => {
                f(cfg)
                return cfg
            })
            await fn()
        }
        let basic = { username: 'u', password: 'p' }
        let rows = {
            'an interceptor adds a field to the body': edit((cfg) => {
                cfg.data = { ...JSON.parse(cfg.data), func: 'other', extra: 1 }
            }),
            'an interceptor adds a field to the body and gives it as text': edit((cfg) => {
                cfg.data = JSON.stringify({ ...JSON.parse(cfg.data), extra: 1 })
            }),
            'an interceptor removes the body': edit((cfg) => {
                cfg.data = undefined
            }),
            'an interceptor changes the type of the body': edit((cfg) => {
                cfg.headers['content-type'] = 'text/plain'
            }),
            'an interceptor compresses the body': edit((cfg) => {
                cfg.data = Buffer.from('short')
                cfg.headers.set('Content-Encoding', 'gzip')
                cfg.headers.set('Content-Length', '5')
            }),
            'an interceptor sets Authorization': edit((cfg) => cfg.headers.set('Authorization', 'Bearer other')),
            'an interceptor sets authorization in lower case': edit((cfg) => {
                cfg.headers.authorization = 'Bearer other'
            }),
            'an interceptor removes Authorization': edit((cfg) => cfg.headers.delete('Authorization')),
            'an interceptor sets Authorization to false': edit((cfg) => cfg.headers.set('Authorization', false)), //axios以false表示不送該標頭, 且其後不加覆寫旗標之set不生效
            'an interceptor replaces the headers': edit((cfg) => {
                cfg.headers = { 'AUTHORIZATION': 'Basic dTpw', 'x-app': 'app' }
            }),
            'an interceptor sets auth': edit((cfg) => {
                cfg.auth = basic
            }),
            'an interceptor gives its own adapter': edit((cfg) => {
                cfg.adapter = axios.defaults.adapter
                cfg.auth = basic
                cfg.data = 'other'
                cfg.headers.set('Authorization', 'Bearer other')
            }),
            'an interceptor wraps the adapter': edit((cfg) => {
                let prev = cfg.adapter
                cfg.adapter = (c) => {
                    c.data = 'other'
                    c.headers.set('Authorization', 'Bearer other')
                    return prev(c)
                }
            }),
            'an interceptor removes the adapter': edit((cfg) => {
                cfg.adapter = undefined
                cfg.headers.set('Authorization', 'Bearer other')
            }),
            'axios.defaults.auth': (fn) => withDefaults({ auth: basic }, fn),
        }

        for (let [title, install] of Object.entries(rows)) {
            for (let name of ADAPTERS) {
                it(`${title} [real HTTP, ${name}]`, async function() {
                    axios.defaults.adapter = name
                    await install(async function() {
                        axios.interceptors.request.use((cfg) => {
                            cfg.headers['x-app'] = 'app'
                            return cfg
                        })
                        let got = []
                        let opt = {
                            authenticate: (t) => t === 'tk',
                            funcs: { echo: (v) => v },
                        }
                        await withBoot('external', opt, async function(url, h) {
                            h.server.ext('onPreHandler', (req, r) => {
                                let { authorization, 'content-type': type, 'content-encoding': encoding, 'x-app': app } = req.headers
                                let payload = JSON.parse(req.payload)
                                got.push({ authorization, type, encoding, app, keys: Object.keys(payload).sort(), func: payload.func })
                                return r.continue
                            })
                            let c = mkClient({ url })
                            await until(() => c.state !== 'pending' || c.errs.length > 0)
                            assert.deepEqual(c.errs, [])
                            assert.deepEqual(await c.value.echo({ a: '值' }), { a: '值' })
                            assert.deepEqual(got, ['getFuncs', 'echo'].map((func) => ({
                                authorization: 'Bearer tk',
                                type: 'application/json',
                                encoding: undefined,
                                app: 'app', //攔截器所加之其他標頭照常送出
                                keys: ['clientId', 'func', 'input'],
                                func,
                            })))
                        })
                    })
                })
            }
        }

        it('an adapter given by an interceptor is the one that sends, once per request, and gets the headers and the body of this package', async function() {
            let reqs = useAdapter(() => {
                throw new Error('must not be used')
            })
            let got = []
            axios.interceptors.request.use((cfg) => {
                cfg.headers.set('Authorization', 'Bearer other')
                cfg.data = 'other'
                cfg.adapter = async (config) => {
                    got.push([config.headers.get('Authorization'), JSON.parse(config.data).func])
                    return { data: list(['add']), status: 200, statusText: 'OK', headers: {}, config, request: {} }
                }
                return cfg
            })
            let fs = await mkClient().pm
            await fs.add(1)
            assert.deepEqual(got, [['Bearer tk', 'getFuncs'], ['Bearer tk', 'add']])
            assert.deepEqual(reqs, [])
        })

        for (let name of ADAPTERS) {

            it(`a url that can not be used is refused at the first attempt although an interceptor gives its own adapter [real ${name} adapter]`, async function() {
                axios.interceptors.request.use((cfg) => ({ ...cfg, adapter: name }))
                let c = mkClient({ url: 'http://127.0.0.1:99999/api' })
                await until(() => c.state !== 'pending' || c.errs.length > 0)
                assert.equal(c.value?.message, 'invalid opt.url: can not create a connection')
                assert.deepEqual([c.state, c.errs, timers], ['rejected', [], []])
            })

            it(`every attempt and every call after a failed first attempt sends the token and the body of this package [real HTTP, ${name}]`, async function() {
                axios.defaults.adapter = name
                axios.interceptors.request.use((cfg) => {
                    cfg.auth = basic
                    cfg.data = 'other'
                    cfg.headers.set('Authorization', 'Bearer other')
                    return cfg
                })
                let got = []
                let opt = {
                    authenticate: (t) => t === 'tk',
                    funcs: { echo: (v) => v },
                }
                await withBoot('external', opt, async function(url, h) {
                    h.server.ext('onPreHandler', (req, r) => {
                        got.push([req.headers.authorization, JSON.parse(req.payload).func])
                        return got.length === 1 ? r.response({ output: { err: 'busy' }, reject: true }).code(503).takeover() : r.continue
                    })
                    let c = mkClient({ url })
                    await until(() => c.errs.length === 1)
                    assert.deepEqual([c.errs, c.state], [[remoteErr('busy')], 'pending'])
                    mock.timers.tick(1000)
                    await until(() => c.state !== 'pending' || c.errs.length > 1)
                    assert.equal(c.errs.length, 1)
                    assert.equal(await c.value.echo(7), 7)
                    assert.deepEqual(got, [['Bearer tk', 'getFuncs'], ['Bearer tk', 'getFuncs'], ['Bearer tk', 'echo']])
                })
            })

        }

    })

    describe('getting the function list fails', function() {

        for (let name of ADAPTERS) {

            it(`[real HTTP, ${name}] a refused token: opt.error once per attempt with the error, opt.reconn once per retry, pending; it connects once the token is accepted`, async function() {
                axios.defaults.adapter = name
                let ok = false
                let auths = 0
                let opt = {
                    authenticate: () => {
                        auths += 1
                        return ok
                    },
                    funcs: { add: ({ p1, p2 }) => p1 + p2 },
                }
                await withBoot('external', opt, async function(url) {
                    let c = mkClient({ url })
                    for (let i = 1; i <= 3; i++) {
                        await until(() => c.errs.length === i)
                        await settle()
                        assert.deepEqual(c.errs, Array(i).fill(DENIED))
                        assert.equal(auths, i)
                        assert.equal(c.reconns, i - 1)
                        assert.equal(c.state, 'pending')
                        ok = i === 3
                        mock.timers.tick(999)
                        assert.equal(c.reconns, i - 1)
                        mock.timers.tick(1)
                        assert.equal(c.reconns, i)
                    }
                    await until(() => c.state === 'resolved')
                    assert.equal(c.errs.length, 3)
                    assert.equal(await c.value.add({ p1: 1, p2: 2 }), 3)
                })
            })

            it(`[real HTTP, ${name}] filterFuncs fails: opt.error gets 'can not filter functions'`, async function() {
                axios.defaults.adapter = name
                await withBoot('external', { filterFuncs: () => 5 }, async function(url) {
                    let c = mkClient({ url })
                    await until(() => c.errs.length === 1)
                    assert.deepEqual(c.errs, [remoteErr('can not filter functions')])
                    assert.equal(c.state, 'pending')
                    await c.pm.close()
                })
            })

        }

        it('the value given to opt.error for other answers', async function() {
            let rows = [
                [() => {
                    throw httpErr(413, { output: { err: 'payload too large' }, reject: true })
                }, remoteErr('payload too large')],
                [() => {
                    throw httpErr(503, { output: { err: 'server is closed' }, reject: true })
                }, remoteErr('server is closed')],
                [() => {
                    throw httpErr(502, '<html>bad gateway</html>')
                }, NOTOURS],
                [() => {
                    throw httpErr(502, '')
                }, NOTOURS],
                [() => {
                    throw httpErr(502)
                }, FAILCONN], //本文未收完
                [() => ({ output: { err: 'x' } }), remoteErr('x')],
                [() => ({}), NOTOURS],
                [() => '<html></html>', NOTOURS],
                [() => '', NOTOURS],
                [() => [1], NOTOURS],
                [() => 5, NOTOURS],
                [() => true, NOTOURS],
                [() => null, NOTOURS],
                [() => undefined, NOTOURS],
            ]
            for (let i = 0; i < rows.length; i++) {
                timers.length = 0
                useAdapter(rows[i][0])
                let c = mkClient()
                await settle()
                assert.deepEqual(c.errs, [rows[i][1]], `row ${i}`)
                assert.equal(c.state, 'pending', `row ${i}`)
                assert.equal(timers.length, 1, `row ${i}`)
                await c.pm.close()
            }
        })

        it('[real HTTP] a name and a name below it both work, a name that can not be added is skipped, nothing is reported or retried', async function() {
            axios.defaults.adapter = 'http'
            let gets = 0
            let opt = {
                filterFuncs: (t, fs) => {
                    gets += 1
                    return fs
                },
                funcs: { 'user.group': () => 'group!', 'user': () => 'user!', 'user.name': () => 'name!', 'ok': () => 'ok!' },
            }
            let { unhandled } = await collectUnhandled(function() {
                return withBoot('external', opt, async function(url) {
                    let c = mkClient({ url })
                    await until(() => c.state !== 'pending' || c.errs.length > 0)
                    assert.equal(c.state, 'resolved')
                    assert.equal(await c.value.user(), 'user!')
                    assert.equal(await c.value.user.group(), 'group!') //名單內user.group先於user, 不被蓋掉
                    assert.equal(typeof c.value.user.name, 'string') //函數本身已有name, 故略過user.name
                    assert.equal(await c.value.ok(), 'ok!')
                    mock.timers.tick(5000)
                    await settle()
                    assert.deepEqual(c.errs, [])
                    assert.deepEqual(timers, [])
                    assert.equal(gets, 4) //取名單1次, 呼叫3次
                })
            })
            assert.deepEqual(unhandled, [])
        })

        //名單, 與每個名稱所在處被呼叫時實際執行之函數(null為該處沒有本套件所綁之函數)
        let nameRows = [
            ['a name and the names below it', ['user', 'user.group', 'user.group.list', 'ok'], ['user', 'user.group', 'user.group.list', 'ok']],
            ['names that a function already has, or can not get', ['user', 'user.name', 'user.name.x', 'user.group'], ['user', null, null, 'user.group']],
            ['names below one name that are numbers', ['v.0', 'v.1', 'v.2', 'v.10'], ['v.0', 'v.1', 'v.2', 'v.10']],
            ['numbers and texts below one name', ['v.0', 'v.b', 'v.1'], ['v.0', 'v.b', 'v.1']],
            ['a number and length below one name', ['a.0', 'a.length', 'ok'], ['a.0', 'a.length', 'ok']],
            ['numbers below one name in two spellings', ['a.2', 'a[0]', 'ok'], ['a.2', 'a[0]', 'ok']],
            ['spellings of one place: the shortest one is used', ['a.b', 'a["b"]', 'a[\'b\']', 'ok'], ['a.b', 'a.b', 'a.b', 'ok']],
            ['spellings of one place: a short one that sorts later by text, and two of the same length', ['["b"]', 'b', 'a["b"]', 'a[\'b\']'], ['b', 'b', 'a["b"]', 'a["b"]']],
            ['a dot inside one part: not the same place as two parts with the same text', ['x.y', '["x.y"].z', 'ok'], ['x.y', '["x.y"].z', 'ok']],
            ['a spelling as long as the name below it', ['["u"]', 'u.abc', 'ok'], ['["u"]', 'u.abc', 'ok']],
            ['a spelling longer than the names below it', ['["user"]', 'user.x', 'user.group'], ['["user"]', 'user.x', 'user.group']],
            ['names that a function only inherits, or that every object has', ['user', 'user.call', 'toString', 'ok'], ['user', 'user.call', 'toString', 'ok']],
            ['names that a function inherits but can not be assigned', ['user', 'user.caller', 'user.arguments', 'ok'], ['user', 'user.caller', 'user.arguments', 'ok']],
            ['keys that are never offered', ['constructor', 'a.__proto__', 'user', 'user.prototype', 'ok'], [null, null, 'user', null, 'ok']],
            ['then is not offered, then.x and a.then are', ['then', 'then.x', 'a.then', 'ok'], [null, 'then.x', 'a.then', 'ok']],
            ['other spellings of then are not offered either', ['["then"]', '[then]', 'then.x', 'ok'], [null, null, 'then.x', 'ok']],
            ['only then', ['then'], [null]],
            ['toJSON is not offered in any spelling, toJSON.x and a.toJSON are', ['toJSON', '["toJSON"]', 'toJSON.x', 'a.toJSON'], [null, null, 'toJSON.x', 'a.toJSON']],
            ['only toJSON', ['toJSON'], [null]],
            ['only another spelling of then', ['["then"]'], [null]],
        ]
        for (let [title, names, runs] of nameRows) {
            it(`the order of the function list does not matter (${title})`, async function() {
                let shapes = new Set()
                for (let p of perms(names)) {
                    let calls = 0
                    useAdapter((d) => {
                        if (d.func === 'getFuncs') {
                            return list(p)
                        }
                        calls += 1
                        return { output: d.func }
                    })
                    let c = mkClient()
                    await until(() => c.state !== 'pending' || c.errs.length > 0 || calls > 0, `the client of ${p}`)
                    assert.equal(calls, 0, `${p}: no function runs before it is called`)
                    assert.equal(c.state, 'resolved', `${p}`)
                    let got = []
                    for (let name of names) {
                        let f = getOwn(c.value, name)
                        got.push(typeof f === 'function' ? await f(1) : null)
                    }
                    assert.deepEqual(got, runs, `${p}`)
                    assert.deepEqual(c.errs, [], `${p}`)
                    shapes.add(inspect(c.value, { depth: null }))
                }
                assert.deepEqual(timers, [])
                assert.equal(shapes.size, 1, [...shapes].join('\n')) //整個操作物件之形狀亦相同
            })
        }

        it('JSON.stringify on the operation object sends nothing, also when the server has a function named toJSON', async function() {
            let calls = 0
            useAdapter((d) => {
                if (d.func === 'getFuncs') {
                    return list(['toJSON', 'a.b', 'ok'])
                }
                calls += 1
                return { output: d.func }
            })
            let c = mkClient()
            await until(() => c.state !== 'pending' || c.errs.length > 0)
            assert.equal(JSON.stringify(c.value), '{"a":{}}')
            await tick()
            assert.equal(calls, 0)
        })

        it('each level is a plain object whose properties can be replaced and removed', async function() {
            useAdapter((d) => (d.func === 'getFuncs' ? list(['a.b', 'user', 'user.group']) : { output: d.func }))
            let c = mkClient()
            await until(() => c.state !== 'pending' || c.errs.length > 0)
            assert.equal(c.state, 'resolved')
            for (let [o, key] of [[c.value, 'a'], [c.value.a, 'b'], [c.value, 'user'], [c.value.user, 'group']]) {
                let { writable, enumerable, configurable } = Object.getOwnPropertyDescriptor(o, key)
                assert.deepEqual([key, writable, enumerable, configurable], [key, true, true, true])
            }
            assert.equal(Object.getPrototypeOf(c.value), Object.prototype)
            assert.equal(Object.getPrototypeOf(c.value.a), Object.prototype)
            //只有名單所列之各處, 函數之上不多出其他屬性
            let pathsOf = (o) => Object.keys(o).flatMap((k) => [k, ...pathsOf(o[k]).map((v) => `${k}.${v}`)])
            assert.deepEqual(pathsOf(c.value).sort(), ['a', 'a.b', 'user', 'user.group'])
        })

        it('binding a function list leaves every built-in object as it was', async function() {
            //名單, 與各名稱被呼叫時實際執行之函數(null為不提供); 中間段為一般物件、函數或數字層所繼承之成員者, 上層先與下層先各一次
            let rows = [
                [['user', 'user.call.x'], ['user', 'user.call.x']],
                [['user', 'user.call', 'user.call.bind.x'], ['user', 'user.call', 'user.call.bind.x']],
                [['user', 'user.caller.x'], ['user', 'user.caller.x']],
                [['toString', 'toString.call'], ['toString', 'toString.call']],
                [['ok', 'valueOf.a.b'], ['ok', 'valueOf.a.b']],
                [['a.0', 'a.push.x'], ['a.0', 'a.push.x']],
                [['user', 'user.prototype.x', 'user.constructor.x', '__proto__.x', 'a.__proto__.x', 'constructor.prototype.x'], ['user', null, null, null, null, null]],
            ]
            let all = rows.flatMap(([names, runs]) => [{ names, runs }, { names: names.toReversed(), runs: runs.toReversed() }])
            let r = await bindInChild(all.map((v) => v.names))
            assert.deepEqual(r.probe.seen.toSorted(), ['Array.prototype.push.k1 added', 'Function.prototype.bind changed', 'Object.prototype.toString.Symbol(k2) added']) //比對本身看得到各種改動
            assert.deepEqual(r.probe.left, [])
            assert.deepEqual(r.rows, all.map((v) => ({ ...v, ok: true, changed: [] })))
        })

        it('a name that is too long to be read as a path is skipped, the rest works', async function() {
            let n = 1024
            while (!isError(attempt(toPath, `["${'a'.repeat(n)}`))) {
                n *= 2
            }
            useAdapter((d) => (d.func === 'getFuncs' ? list([`["${'a'.repeat(n)}`, 'ok']) : { output: d.func }))
            let { unhandled } = await collectUnhandled(async function() {
                let c = mkClient()
                await until(() => c.state !== 'pending' || c.errs.length > 0)
                assert.equal(c.state, 'resolved')
                assert.deepEqual(Object.keys(c.value), ['ok'])
                assert.equal(await c.value.ok(), 'ok')
                assert.deepEqual(c.errs, [])
            })
            assert.deepEqual(unhandled, [])
        })

        it('[real HTTP] a function named then: the promise resolves and that function never runs', async function() {
            axios.defaults.adapter = 'http'
            let hits = 0
            let opt = {
                funcs: {
                    'then': () => {
                        hits += 1
                        return 'then!'
                    },
                    'then.x': () => 'then.x!',
                    'a.then': () => 'a.then!',
                    'ok': () => 'ok!',
                },
            }
            await withBoot('external', opt, async function(url) {
                let c = mkClient({ url })
                await until(() => c.state !== 'pending' || c.errs.length > 0 || hits > 0)
                assert.equal(hits, 0)
                assert.equal(c.state, 'resolved')
                assert.equal(typeof c.value.then, 'object')
                assert.equal(await c.value.then.x(), 'then.x!')
                assert.equal(await c.value.a.then(), 'a.then!')
                assert.equal(await c.value.ok(), 'ok!')
                assert.equal(hits, 0)
                assert.deepEqual(c.errs, [])
            })
        })

        it('a bracket that is not closed is left out: the name is the same place as the text before it, and the shorter spelling is used', async function() {
            let calls = []
            useAdapter((d) => {
                if (d.func === 'getFuncs') {
                    return list(['a[', 'b[', 'b', 'ok'])
                }
                calls.push(d.func)
                return { output: d.func }
            })
            let wo = await mkClient().pm
            assert.deepEqual(Object.keys(wo).sort(), ['a', 'b', 'ok'])
            assert.deepEqual([await wo.a(), await wo.b(), await wo.ok()], ['a[', 'b', 'ok'])
            assert.deepEqual(calls, ['a[', 'b', 'ok'])
        })

        it('a name with a part that can not be used is skipped as a whole and leaves no empty level; so is a name below a property that a function has: every combination of up to three parts', async function() {
            let segs = ['a', 'name', 'length', 'call', 'then', 'constructor', 'prototype', '__proto__']
            let bad = segs.slice(5)
            let paths = segs.flatMap((a) => [[a], ...segs.flatMap((b) => [[a, b], ...segs.map((c) => [a, b, c])])])

            //各組合各置於不同之起首名稱之下, 互不相干: s者只有該名稱, r者起首名稱本身亦為函數
            useAdapter(() => list(paths.flatMap((p, i) => [`s${i}.${p.join('.')}`, `r${i}`, `r${i}.${p.join('.')}`])))
            let c = mkClient()
            await until(() => c.state !== 'pending' || c.errs.length > 0)
            assert.equal(c.state, 'resolved')

            //leaves, 操作物件內全部函數所在之處; 遇空物件即列出
            let empties = []
            let leaves = (o, at) => Object.keys(o).flatMap(function(k) {
                let here = [...at, k]
                let subs = leaves(o[k], here)
                if (typeof o[k] === 'function') {
                    return [here.join('.'), ...subs]
                }
                if (subs.length === 0) {
                    empties.push(here.join('.'))
                }
                return subs
            })
            let got = leaves(c.value, []).sort()
            assert.deepEqual(empties, [])
            let want = paths.flatMap(function(p, i) {
                let ok = !p.some((k) => bad.includes(k))
                let own = ['name', 'length'].includes(p[0]) //起首名稱為函數者, 此二者為其自有之屬性
                return [`r${i}`, ...(ok ? [`s${i}.${p.join('.')}`] : []), ...(ok && !own ? [`r${i}.${p.join('.')}`] : [])]
            }).sort()
            assert.deepEqual(got, want)
            assert.deepEqual([paths.length, want.length], [584, 584 + 155 + 93])
            assert.deepEqual(c.errs, [])
        })

        it('a String object in the function list is skipped, the rest works', async function() {
            useAdapter((d) => (d.func === 'getFuncs' ? list([new String('boxed'), 'ok']) : { output: d.func })) // eslint-disable-line no-new-wrappers
            let c = mkClient()
            await until(() => c.state !== 'pending' || c.errs.length > 0)
            assert.equal(c.state, 'resolved')
            assert.deepEqual(Object.keys(c.value), ['ok'])
            assert.equal(await c.value.ok(), 'ok')
            assert.deepEqual(c.errs, [])
        })

        it('elements of the function list that are not non-empty strings are skipped, the rest works', async function() {
            //有length者之值無法比較大小(toString與valueOf皆不是函數), 若拿去排序會拋錯而成為未處理之拒絕
            let odd = { length: { toString: 1, valueOf: 1 } }
            useAdapter((d) => (d.func === 'getFuncs' ? list([1, null, true, '', odd, ['then'], ['x'], 'ok']) : { output: d.func }))
            let { unhandled } = await collectUnhandled(async function() {
                let c = mkClient()
                await until(() => c.state !== 'pending' || c.errs.length > 0)
                assert.equal(c.state, 'resolved')
                assert.deepEqual(Object.keys(c.value), ['ok'])
                assert.equal(await c.value.ok(), 'ok')
                assert.deepEqual(c.errs, [])
            })
            assert.deepEqual(unhandled, [])
        })

    })

    describe('close', function() {

        //quiet, 關閉後5秒內請求、error、reconn皆0次, 建構Promise維持原狀
        async function quiet(c, reqs) {
            let n = reqs.length
            let errs = c.errs.length
            let reconns = c.reconns
            let state = c.state
            for (let i = 0; i < 5; i++) {
                mock.timers.tick(1000)
                await settle(5)
            }
            assert.equal(reqs.length, n)
            assert.equal(c.errs.length, errs)
            assert.equal(c.reconns, reconns)
            assert.equal(c.state, state)
        }

        it('while the first request is running: it is aborted, nothing is reported, the promise stays pending; closing again gives the same promise', async function() {
            let answer = null
            let reqs = useAdapter(() => new Promise((resolve) => {
                answer = resolve
            }))
            let c = mkClient()
            await until(() => reqs.length === 1)
            let p1 = c.pm.close()
            assert.ok(p1 instanceof Promise)
            assert.equal(c.pm.close(), p1)
            assert.equal(await p1, undefined)
            assert.equal(reqs[0].config.signal.aborted, true)
            answer(list(['add'])) //關閉後才到之回覆
            await settle()
            assert.equal(c.state, 'pending')
            assert.deepEqual(timers, [])
            await quiet(c, reqs)
        })

        it('right after construction, before the request leaves: nothing is sent later', async function() {
            let reqs = useAdapter(() => list([]))
            let c = mkClient()
            c.pm.close()
            await settle()
            assert.equal(reqs.length <= 1, true)
            assert.equal(c.state, 'pending')
            await quiet(c, reqs)
        })

        it('while waiting to retry: the timer is cleared', async function() {
            let reqs = useAdapter(() => {
                throw connErr()
            })
            let c = mkClient()
            await until(() => c.errs.length === 1)
            assert.equal(timers.length, 1)
            await c.pm.close()
            await quiet(c, reqs)
            assert.equal(reqs.length, 1)
            assert.equal(c.reconns, 0)
        })

        it('while connected and idle: nothing is sent later, a later call is refused without a request', async function() {
            let reqs = useAdapter(() => list(['add']))
            let c = mkClient()
            let wo = await c.pm
            await until(() => c.state === 'resolved')
            assert.equal(await c.pm.close(), undefined)
            assert.equal((await caught(wo.add(1))).code, 'W_COMOR_CLOSED')
            await quiet(c, reqs)
            assert.equal(reqs.length, 1) //只有取得名單
            assert.deepEqual(c.errs, [])
            assert.deepEqual(timers, [])
        })

        it('inside opt.error and inside opt.reconn: no further request', async function() {
            for (let at of ['error', 'reconn']) {
                let reqs = useAdapter(() => {
                    throw connErr()
                })
                let hits = 0
                let c = mkClient({
                    [at]: () => {
                        hits += 1
                        c.pm.close()
                    },
                })
                await settle()
                mock.timers.tick(1000)
                await settle()
                assert.equal(hits, 1, at)
                assert.equal(reqs.length, 1, at)
                assert.deepEqual([c.errs.length, c.reconns], [at === 'error' ? 0 : 1, 0], at) //另一個回呼之次數: 於error內關閉者reconn為0次
                await quiet(c, reqs)
                assert.equal(hits, 1, at)
            }
        })

        it('while the input of a call is being serialized: that call rejects with W_COMOR_CLOSED and is not sent; the input of a later call is not read', async function() {
            let rows = {
                'toJSON closes': (close) => ({ a: { toJSON: () => close() } }),
                'an accessor closes': (close) => ({
                    get a() {
                        return close()
                    },
                }),
                'toJSON closes, then throws': (close) => ({
                    toJSON() {
                        close()
                        throw new Error('x')
                    },
                }),
            }
            for (let [title, mkInput] of Object.entries(rows)) {
                let reqs = useAdapter((d) => (d.func === 'getFuncs' ? list(['f']) : hang()))
                let c = mkClient()
                await until(() => c.state === 'resolved')
                let r = await settled(c.value.f(mkInput(() => {
                    c.pm.close()
                    return 1
                })))
                assert.equal(r.ok, false, title)
                assert.ok(r.e instanceof Error, title)
                assert.equal(r.e.code, 'W_COMOR_CLOSED', title)
                assert.equal(r.e.message, 'client is closed, can not call: f', title)
                let reads = 0
                let e = await caught(c.value.f({
                    toJSON() {
                        reads += 1
                    },
                }))
                assert.equal(e.code, 'W_COMOR_CLOSED', title)
                assert.equal(reads, 0, title)
                await quiet(c, reqs)
                assert.equal(reqs.length, 1, title) //只有取得名單
            }
        })

        it('while calls are running: each rejects with W_COMOR_CLOSED and its request is aborted; finished calls are left alone; later calls are refused without a request', async function() {
            let reqs = useAdapter((d) => (d.func === 'getFuncs' ? list(['add', 'wait']) : d.func === 'add' ? { output: 1 } : hang()))
            let c = mkClient()
            await until(() => c.state === 'resolved')
            let wo = c.value
            assert.equal(await wo.add({}), 1)
            let pms = [caught(wo.wait({})), caught(wo.wait({}))]
            await until(() => reqs.length === 4)
            await c.pm.close()
            for (let e of await Promise.all(pms)) {
                assert.ok(e instanceof Error)
                assert.equal(e.code, 'W_COMOR_CLOSED')
                assert.equal(e.message, 'client is closed before getting the reply')
            }
            assert.deepEqual(reqs.map((r) => r.config.signal.aborted), [false, false, true, true])
            let e = await caught(wo.add({}))
            assert.ok(e instanceof Error)
            assert.equal(e.code, 'W_COMOR_CLOSED')
            assert.equal(e.message, 'client is closed, can not call: add')
            assert.equal(reqs.length, 4)
            await quiet(c, reqs)
            assert.deepEqual(c.errs, [])
        })

        for (let name of ADAPTERS) {
            it(`[real HTTP, ${name}] the server sees the connection of a running call end`, async function() {
                axios.defaults.adapter = name
                let started = false
                let opt = {
                    funcs: {
                        wait: () => {
                            started = true
                            return hang()
                        },
                    },
                }
                await withBoot('external', opt, async function(url, h) {
                    let c = mkClient({ url })
                    await until(() => c.state === 'resolved')
                    let raws = []
                    h.server.listener.on('request', (req, res) => raws.push(res))
                    let pm = caught(c.value.wait({}))
                    await until(() => started)
                    await c.pm.close()
                    assert.equal((await pm).code, 'W_COMOR_CLOSED')
                    await until(() => raws[0].destroyed, 'the disconnect at the server')
                })
            })
        }

        it('a refused constructor also has close, which does nothing', async function() {
            let reqs = useAdapter(() => list([]))
            for (let opt of [{ token: '' }, { url: '' }]) {
                let c = mkClient(opt)
                assert.equal(typeof c.pm.close, 'function')
                assert.equal(await c.pm.close(), undefined)
                await until(() => c.state === 'rejected')
                await quiet(c, reqs)
            }
            assert.deepEqual(reqs, [])
        })

    })

    describe('sending and errors', function() {

        it('input that can not be serialized: W_COMOR_INVALID_INPUT and no request', async function() {
            let reqs = useAdapter(() => list(['add']))
            let wo = await new WComorHapiClient({})
            let circular = {}
            circular.o = circular
            for (let input of [1n, { a: 1n }, circular, {
                toJSON() {
                    throw new Error('SECRET-tojson')
                },
            }]) {
                let e = await caught(wo.add(input))
                assert.ok(e instanceof Error)
                assert.equal(e.code, 'W_COMOR_INVALID_INPUT')
                assert.equal(e.message, 'can not serialize input')
            }
            assert.equal(reqs.length, 1) //只有取得名單
        })

        it('a token that contains a NUL character is valid and is sent encoded', async function() {
            let reqs = useAdapter(() => list(['add']))
            let wo = await mkClient({ token: 'a\0b' }).pm
            assert.equal(typeof wo.add, 'function')
            assert.deepEqual(reqs.map((v) => v.config.headers.get('Authorization')), ['Bearer a%00b'])
        })

        it('axios.defaults.transformRequest set by the page does not change the body that is sent', async function() {
            let t0 = axios.defaults.transformRequest
            let n = 0
            axios.defaults.transformRequest = [() => {
                n += 1
                return '{"changed":true}'
            }]
            try {
                let reqs = useAdapter((data) => data.func === 'getFuncs' ? list(['add']) : { output: 3 })
                let wo = await mkClient().pm
                assert.equal(await wo.add({ p1: 1 }), 3)
                assert.deepEqual(reqs.map((v) => [v.data.func, v.data.input]), [['getFuncs', null], ['add', { p1: 1 }]])
                assert.equal(n, 0) //亦不執行, 否則其拋錯會使呼叫失敗
            }
            finally {
                axios.defaults.transformRequest = t0
            }
        })

        for (let name of ADAPTERS) {
            for (let responseType of ['text', 'json', 'arraybuffer']) {
                it(`[real HTTP, ${name}] axios.defaults.responseType '${responseType}' set by the page changes neither the function list nor the results`, async function() {
                    axios.defaults.adapter = name
                    let opt = {
                        authenticate: (t) => t === 'tk',
                        funcs: {
                            echo: (v) => v,
                            bad: () => Promise.reject('no'),
                        },
                    }
                    await withBoot('external', opt, async function(url) {
                        await withDefaults({ responseType }, async function() {
                            let c = mkClient({ url, token: 'tk' })
                            await until(() => c.state === 'resolved' || c.errs.length > 0)
                            assert.deepEqual([c.state, c.errs], ['resolved', []])
                            assert.deepEqual(await c.value.echo({ a: [1, null] }), { a: [1, null] })
                            assert.deepEqual(errOf(await caught(c.value.bad({}))), remoteErr('no'))
                            let refused = mkClient({ url, token: 'other' })
                            await until(() => refused.errs.length > 0)
                            assert.deepEqual(refused.errs[0], DENIED)
                            await refused.pm.close()
                        })
                    })
                })
            }
        }

        it('[real fetch adapter] the fetch given in axios.defaults.env is the one used', async function() {
            axios.defaults.adapter = 'fetch'
            let env0 = axios.defaults.env
            let urls = []
            axios.defaults.env = {
                ...env0,
                fetch: async (req) => {
                    urls.push(typeof req === 'string' ? req : req.url)
                    return new Response(JSON.stringify(list(['add'])), { status: 200, headers: { 'content-type': 'application/json' } })
                },
            }
            try {
                let wo = await mkClient().pm
                assert.equal(typeof wo.add, 'function')
                assert.deepEqual(urls, ['http://127.0.0.1:9/api'])
            }
            finally {
                axios.defaults.env = env0
            }
        })

        it('the outcome of a call follows the answer', async function() {
            let fail = (e) => () => {
                throw e
            }
            let rows = [
                ['413 with output', fail(httpErr(413, { output: { err: 'payload too large' }, reject: true })), remoteErr('payload too large')],
                ['401 with output', fail(httpErr(401, { output: { err: 'can not authenticate token' }, reject: true })), DENIED],
                ['an http error whose output is null', fail(httpErr(500, { output: null })), NOTOURS],
                ['an http error with another object', fail(httpErr(500, { statusCode: 500 })), NOTOURS],
                ['an http error with text', fail(httpErr(502, '<html>')), NOTOURS],
                ['an http error with an array', fail(httpErr(500, [1])), NOTOURS],
                ['an http error without a body', fail(httpErr(500, '')), NOTOURS],
                ['an http error whose body is null', fail(httpErr(500, null)), NOTOURS],
                ['an http error with the body false', fail(httpErr(500, false)), NOTOURS],
                ['an http error with the body 0', fail(httpErr(500, 0)), NOTOURS],
                ['an http error whose body did not arrive whole', fail(httpErr(500)), FAILCONN],
                ['a lost connection', fail(connErr()), FAILCONN],
                ['a request that can not be made', fail(new Error('x')), FAILCONN],
                ...['<html></html>', '', [1], 5, true, false, null, undefined].map((v) => [`200 with ${JSON.stringify(v)}`, () => v, NOTOURS]),
                ['200 with reject', () => ({ output: { err: 'x' }, reject: true }), remoteErr('x')],
                ['200 with reject, a name and a code', () => ({ output: { err: 'x', name: 'TypeError', code: 0 }, reject: true }), remoteErr('x', { remoteName: 'TypeError', remoteCode: 0 })],
                ['200 with reject and no output', () => ({ reject: true }), NOTOURS],
            ]
            for (let [title, answer, want] of rows) {
                useAdapter((d) => (d.func === 'getFuncs' ? list(['f']) : answer()))
                let c = mkClient()
                await until(() => c.state === 'resolved')
                let e = await caught(c.value.f({}))
                assert.ok(e instanceof Error, title)
                assert.deepEqual(errOf(e), want, title)
                assert.deepEqual(c.errs, [], title)
            }
        })

        for (let name of ADAPTERS) {

            it(`[real HTTP, ${name}] token and input of any text arrive unchanged; the token travels in the header only`, async function() {
                axios.defaults.adapter = name
                let seen = []
                let bodies = []
                let token = '權杖 1/+%'
                let opt = {
                    authenticate: (t) => {
                        seen.push(t)
                        return t === token
                    },
                    funcs: { echo: (v) => v },
                }
                await withBoot('external', opt, async function(url, h) {
                    h.server.ext('onPreHandler', (req, r) => {
                        bodies.push([Object.keys(JSON.parse(req.payload)).sort(), req.headers['content-type']])
                        return r.continue
                    })
                    let wo = await mkClient({ url, token }).pm
                    let input = { a: '中文 "引號" \\ \n 😀', b: [1, null, { c: true }] }
                    assert.deepEqual(await wo.echo(input), input)
                    assert.equal(await wo.echo('"5"'), '"5"')
                    assert.equal(await wo.echo(), null)
                    assert.deepEqual(seen, Array(4).fill(token))
                    for (let [keys, type] of bodies) {
                        assert.deepEqual(keys, ['clientId', 'func', 'input'])
                        assert.equal(type, 'application/json')
                    }
                })
            })

            it(`[real HTTP, ${name}] input.mode has no special meaning: 5 modes x 6 outcomes give the same result`, async function() {
                axios.defaults.adapter = name
                let st = { deny: false, hide: false, got: [] }
                let keep = (f) => (input) => {
                    st.got.push(input)
                    return f()
                }
                let opt = {
                    authenticate: () => !st.deny,
                    filterFuncs: (t, fs) => fs.filter((v) => !(st.hide && v === 'gone')),
                    funcs: {
                        value: keep(() => ({ a: 1 })),
                        nothing: keep(() => undefined),
                        fail: keep(() => {
                            throw Object.assign(new Error('boom'), { code: 'E1' })
                        }),
                        big: keep(() => 1n),
                        gone: keep(() => 1),
                    },
                }
                let rows = [
                    ['value', { resolved: { a: 1 } }],
                    ['nothing', { resolved: undefined }],
                    ['fail', remoteErr('boom', { remoteName: 'Error', remoteCode: 'E1' })],
                    ['big', remoteErr('can not serialize output')],
                    ['gone', NOTFOUND],
                    ['denied', DENIED],
                ]
                await withBoot('external', opt, async function(url) {
                    let wo = await mkClient({ url }).pm
                    st.hide = true
                    for (let mode of [undefined, 'download file', 'upload file', 'other', 5]) {
                        for (let [func, want] of rows) {
                            st.got.length = 0
                            st.deny = func === 'denied'
                            let input = mode === undefined ? { x: 1 } : { mode, x: 1 }
                            let r = errOf(await caught(wo[st.deny ? 'value' : func](input)))
                            assert.deepEqual(r, want, `${mode} | ${func}`)
                            assert.deepEqual(st.got, func === 'gone' || st.deny ? [] : [input], `${mode} | ${func}`)
                        }
                    }
                })
            })

            it(`[real HTTP, ${name}] after connecting, a token or a function that is no longer allowed only fails that call; it works again once allowed`, async function() {
                axios.defaults.adapter = name
                let deny = false
                let hide = false
                let opt = {
                    authenticate: () => !deny,
                    filterFuncs: (t, fs) => (hide ? [] : fs),
                    funcs: { ok: () => 'ok!' },
                }
                await withBoot('external', opt, async function(url) {
                    let c = mkClient({ url })
                    await until(() => c.state === 'resolved')
                    let f = c.value.ok
                    for (let [set, want] of [[(b) => {
                        deny = b
                    }, DENIED], [(b) => {
                        hide = b
                    }, NOTFOUND]]) {
                        set(true)
                        let e = await caught(f())
                        assert.ok(e instanceof Error)
                        assert.deepEqual(errOf(e), want)
                        set(false)
                        assert.equal(await f(), 'ok!')
                    }
                    mock.timers.tick(5000)
                    await settle()
                    assert.deepEqual(c.errs, [])
                    assert.equal(c.reconns, 0)
                    assert.equal(c.value.ok, f)
                })
            })

            it(`[real HTTP, ${name}] a function that returns { err } itself is a normal result`, async function() {
                axios.defaults.adapter = name
                await withBoot('external', { funcs: { f: () => ({ err: 'x' }) } }, async function(url) {
                    let wo = await mkClient({ url }).pm
                    assert.deepEqual(await wo.f(), { err: 'x' })
                })
            })

        }

    })

    describe('test net guard', function() {

        it('a client left on the default url is blocked before it leaves this process', async function() {
            for (let name of ADAPTERS) {
                axios.defaults.adapter = name
                let c = mkClient({ url: undefined })
                await until(() => c.errs.length === 1)
                assert.deepEqual(c.errs, [FAILCONN], name)
                await c.pm.close()
                assert.deepEqual([...new Set(takeBlocked())], ['localhost:8080'], name)
            }
        })

    })

})
