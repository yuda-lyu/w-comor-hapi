import { EventEmitter } from 'node:events'
import http from 'node:http'
import net from 'node:net'
import Hapi from '@hapi/hapi'
import WComorHapiServer from '../../src/WComorHapiServer.mjs'
import './netGuard.mjs' //擋下非本機之連線, 並使該案轉紅


//載入時取得之真實Hapi.server(其後測試會暫時換掉Hapi.server)
let realServer = Hapi.server


//載入時取得之真實計時器(測試會以mock.timers換掉setTimeout)
let realSetTimeout = setTimeout
let realClearTimeout = clearTimeout


//DENY, 驗證不通過之回覆本文
let DENY = '{"output":{"err":"can not authenticate token"},"reject":true}'


//DISCONNECTED, 使用端沒有收到回覆者之失敗值(經errOf)
let DISCONNECTED = { code: 'W_COMOR_DISCONNECTED', message: 'connection is closed before getting the reply' }


//remoteErr, 使用端收到失敗之回覆者之失敗值(經errOf), extra為對端所給之{ remoteName, remoteCode }; 不是本套件伺服器之回覆者為預設之訊息
function remoteErr(message = 'unknown error', extra = {}) {
    return { code: 'W_COMOR_REMOTE_ERROR', message, ...extra }
}


//errOf, 錯誤物件改為可逐鍵比對之物件: 訊息與全部可列舉之自有鍵, 其他值原樣
function errOf(e) {
    return e instanceof Error ? { message: e.message, ...e } : e
}


//tick, 僅供讓出事件迴圈用
function tick() {
    return new Promise(function(resolve) {
        setImmediate(resolve)
    })
}


/**
 * 有界等待f()成立(每次讓出事件迴圈後重看, 不受mock.timers影響), 逾時即拋錯
 */
async function until(f, what = 'condition', ms = 4000) {
    let t0 = performance.now()
    while (!f()) {
        if (performance.now() - t0 > ms) {
            throw new Error(`timeout waiting for ${what}`)
        }
        await tick()
    }
}


/**
 * 有界等待pm之落定, 回傳{ ok: true, v }(成功)、{ ok: false, e }(拒絕)或{ hang: true }(逾時), 不懸置
 */
function settled(pm, ms = 3000) {
    let t
    return Promise.race([
        pm.then((v) => ({ ok: true, v }), (e) => ({ ok: false, e })),
        new Promise(function(resolve) {
            t = realSetTimeout(() => resolve({ hang: true }), ms)
        }),
    ]).finally(() => realClearTimeout(t))
}


/**
 * 建立本機hapi伺服器(port 0由系統配發, 僅綁127.0.0.1, 不外連), 供傳入WComorHapiServer之opt.serverHapi
 * mount(server)於server.start()前呼叫, 內部通常為new WComorHapiServer({ serverHapi: server, ... })
 *
 * @returns {Promise<{server: Object, url: String, stop: Function}>} url為`${uri}/api`
 */
async function startHost(mount) {
    let server = realServer({ port: 0, host: '127.0.0.1', routes: { cors: true }, debug: false })
    await mount(server)
    await server.start()
    return {
        server,
        url: `${server.info.uri}/api`,
        async stop() {
            await server.stop({ timeout: 500 })
        },
    }
}


/**
 * 依mode啟動WComorHapiServer: 'external'掛入本測試建立之hapi伺服器, 'standalone'由套件自建(port 0, 127.0.0.1)
 * 未給funLog時不輸出診斷(明給undefined者除外)
 *
 * @returns {Promise<{url: String, srv: Object, server: Object, stop: Function}>} srv為套件回傳之{ port, close }, server為hapi伺服器(可取路由表)
 */
async function boot(mode, opt) {
    let apiName = typeof opt.apiName === 'string' && opt.apiName !== '' ? opt.apiName : 'api'
    let o = { funLog: () => {}, ...opt }
    if (mode === 'external') {
        let srv
        let h = await startHost(async function(server) {
            srv = await new WComorHapiServer({ ...o, serverHapi: server })
        })
        return { url: `${h.server.info.uri}/${apiName}`, srv, server: h.server, stop: h.stop }
    }
    let rh = realHapi()
    try {
        let srv = await new WComorHapiServer({ port: 0, host: '127.0.0.1', ...o })
        return { url: `http://127.0.0.1:${srv.port}/${apiName}`, srv, server: rh.servers[0].server, stop: () => rh.stopAll() }
    }
    finally {
        rh.restore()
    }
}


/**
 * 以boot啟動後執行fn(url, h), 結束一定停止
 */
async function withBoot(mode, opt, fn) {
    let h = await boot(mode, opt)
    try {
        return await fn(h.url, h)
    }
    finally {
        await h.stop()
    }
}


/**
 * 送出請求, 可指定方法、標頭與原始本文, 有界等待(逾時即拒絕, 供判定請求永懸)
 *
 * @returns {Promise<{status: Number, headers: Headers, body: *, text: String}>} body為本文以JSON解析之結果, 不是JSON者為null
 */
async function send(url, { method = 'POST', headers = {}, body, ms = 4000 } = {}) {
    let res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(ms) })
    let text = await res.text()
    let r = null
    try {
        r = JSON.parse(text)
    }
    catch (err) {
        r = null
    }
    return { status: res.status, headers: res.headers, body: r, text }
}


/**
 * bearer, 由token組出標頭, 未給者無authorization
 */
function bearer(token) {
    return token === undefined ? {} : { authorization: `Bearer ${encodeURIComponent(token)}` }
}


/**
 * POST JSON, data.token取出放入標頭Authorization, 其餘照送
 */
function post(url, data, ms = 4000) {
    let { token, ...rest } = data
    return send(url, { headers: { 'content-type': 'application/json', ...bearer(token) }, body: JSON.stringify(rest), ms })
}


/**
 * 開啟一個可只送部分本體之請求(不自動結束), 供重現本體停住與請求端中斷
 *
 * @returns {{ req: Object, status: Number|null, text: String, error: String|null, ended: Boolean, closed: Promise }} 各欄隨事件更新, closed於請求端之連線結束時resolve
 */
function openReq(url, { method = 'POST', headers = {}, chunk = '' } = {}) {
    let st = { req: null, status: null, headers: null, text: '', error: null, ended: false }
    st.req = http.request(url, { method, headers: { 'content-type': 'application/json', ...headers }, agent: false }, function(res) {
        st.status = res.statusCode
        st.headers = res.headers
        res.on('data', (b) => {
            st.text += b
        })
        res.on('end', () => {
            st.ended = true
        })
        res.on('error', () => {})
    })
    st.closed = new Promise(function(resolve) {
        st.req.on('close', resolve)
    })
    st.req.on('error', function(err) {
        st.error = err.code
    })
    st.req.flushHeaders()
    if (chunk !== '') {
        st.req.write(chunk)
    }
    return st
}


/**
 * 執行fn並收集其間產生之unhandledRejection(讓出事件迴圈兩次後才回傳, 否則同步斷言時收集器必空)
 * mocha對案內之unhandledRejection不判失敗, 故須自行收集; 收集器對同一拒絕可能收到2次, 故回傳去重後之訊息陣列
 *
 * @returns {Promise<{result: *, unhandled: Array<String>}>}
 */
async function collectUnhandled(fn) {
    let got = []
    let h = function(reason) {
        got.push(String((reason && reason.message) || reason))
    }
    process.on('unhandledRejection', h)
    let result
    try {
        result = await fn()
        await tick()
        await tick()
    }
    finally {
        process.off('unhandledRejection', h)
    }
    return { result, unhandled: [...new Set(got)] }
}


/**
 * 暫時把Hapi.server換成替身(不綁埠), 記錄每次呼叫之設定與其後route、stop之呼叫; 用於測試WComorHapiServer之獨立啟動路徑(不使用opt.serverHapi)
 *
 * @param {Object} [opt={}] 輸入設定物件
 * @param {*} [opt.createError] 若有此自有屬性, 替身被呼叫(建立伺服器)時同步拋出該值
 * @param {*} [opt.startError] 若有此自有屬性, 替身之start()拒絕為該值
 * @returns {{ servers: Array, port: Integer, restore: Function }} port為替身回報之實際埠
 */
function fakeHapiServer(opt = {}) {
    let servers = []
    let port = 54321
    Hapi.server = function(cfg) {
        if (Object.hasOwn(opt, 'createError')) {
            throw opt.createError
        }
        let s = {
            cfg,
            routes: [],
            stops: [],
            started: false,
            info: { uri: 'http://fake.invalid', port },
            listener: new EventEmitter(),
            route(r) {
                this.routes.push(r)
            },
            ext() {},
            async start() {
                if (Object.hasOwn(opt, 'startError')) {
                    throw opt.startError
                }
                this.started = true
            },
            async stop(o) {
                this.stops.push(o)
            },
        }
        servers.push(s)
        return s
    }
    return {
        servers,
        port,
        restore() {
            Hapi.server = realServer
        },
    }
}


/**
 * 暫時把Hapi.server換成包裝: 記錄設定後以原設定建立真實伺服器; 未給host者改綁127.0.0.1(不使本機之測試對外開放)
 *
 * @returns {{ servers: Array<{cfg: Object, server: Object}>, stopAll: Function, restore: Function }}
 */
function realHapi() {
    let servers = []
    Hapi.server = function(cfg) {
        let server = realServer({ host: '127.0.0.1', debug: false, ...cfg })
        servers.push({ cfg, server })
        return server
    }
    return {
        servers,
        async stopAll() {
            for (let v of servers) {
                await v.server.stop({ timeout: 500 })
            }
        },
        restore() {
            Hapi.server = realServer
        },
    }
}


/**
 * 以本測試自建之net伺服器占住一個127.0.0.1之port(由系統配發), 供重現綁埠失敗(EADDRINUSE)
 *
 * @returns {Promise<{port: Integer, close: Function}>}
 */
async function occupyPort() {
    let srv = net.createServer()
    await new Promise(function(resolve, reject) {
        srv.once('error', reject)
        srv.listen(0, '127.0.0.1', resolve)
    })
    return {
        port: srv.address().port,
        close() {
            return new Promise(function(resolve) {
                srv.close(resolve)
            })
        },
    }
}


/**
 * 建立收集器, 供傳入opt.funLog: 記錄每次呼叫之訊息、資訊與全部引數, waitFor(n)於收到至少n則時resolve(逾時即reject, 以事件同步不以延時)
 *
 * @returns {{ msgs: Array, infos: Array, calls: Array<Array>, fn: Function, waitFor: Function }}
 */
function mkSink() {
    let msgs = []
    let infos = []
    let calls = []
    return {
        msgs,
        infos,
        calls,
        fn(...args) {
            msgs.push(args[0])
            infos.push(args[1])
            calls.push(args)
        },
        waitFor(n, ms = 4000) {
            return until(() => msgs.length >= n, `${n} messages`, ms)
        },
    }
}


/**
 * 暫時把console.warn換成收集器(不輸出), 供斷言未給funLog時之警告出口; 各欄同mkSink
 *
 * @returns {{ msgs: Array, infos: Array, calls: Array<Array>, waitFor: Function, restore: Function }}
 */
function mockWarn() {
    let { fn, ...sink } = mkSink()
    let w = console.warn
    console.warn = fn
    return {
        ...sink,
        restore() {
            console.warn = w
        },
    }
}


export { DENY, DISCONNECTED, remoteErr, errOf, tick, until, settled, startHost, boot, withBoot, send, bearer, post, openReq, collectUnhandled, fakeHapiServer, realHapi, occupyPort, mkSink, mockWarn }
