import net from 'node:net'
import Hapi from '@hapi/hapi'


//載入時取得之真實Hapi.server(其後測試會暫時換掉Hapi.server)
let realServer = Hapi.server


//sleep, 僅供讓出事件迴圈用
function tick() {
    return new Promise(function(resolve) {
        setImmediate(resolve)
    })
}


/**
 * 建立本機hapi伺服器(port 0由系統配發, 僅綁127.0.0.1, 不外連), 供傳入WComorHapiServer之opt.serverHapi
 * mount(server)於server.start()前呼叫, 內部通常為new WComorHapiServer({ serverHapi: server, ... })
 *
 * @returns {Promise<{server: Object, url: String, stop: Function}>} url為`${uri}/api`
 */
async function startHost(mount) {
    let server = realServer({ port: 0, host: '127.0.0.1', routes: { cors: true } })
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
 * POST JSON, 有界等待(逾時即拒絕, 供判定請求永懸)
 *
 * @returns {Promise<{status: Number, body: *, text: String}>}
 */
async function post(url, data, ms = 4000) {
    let res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
        signal: AbortSignal.timeout(ms),
    })
    let text = await res.text()
    let body = null
    try {
        body = JSON.parse(text)
    }
    catch (err) {
        body = null
    }
    return { status: res.status, body, text }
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
 * 暫時把Hapi.server換成替身(不綁埠), 記錄每次呼叫之設定與其後route之呼叫; 用於測試WComorHapiServer之獨立啟動路徑(不使用opt.serverHapi)
 *
 * @param {Object} [opt={}] 輸入設定物件
 * @param {*} [opt.createError] 若有此自有屬性, 替身被呼叫(建立伺服器)時同步拋出該值
 * @param {*} [opt.startError] 若有此自有屬性, 替身之start()拒絕為該值
 * @returns {{ servers: Array, restore: Function }}
 */
function fakeHapiServer(opt = {}) {
    let servers = []
    Hapi.server = function(cfg) {
        if (Object.hasOwn(opt, 'createError')) {
            throw opt.createError
        }
        let s = {
            cfg,
            routes: [],
            started: false,
            info: { uri: 'http://fake.invalid' },
            route(r) {
                this.routes.push(r)
            },
            async start() {
                if (Object.hasOwn(opt, 'startError')) {
                    throw opt.startError
                }
                this.started = true
            },
        }
        servers.push(s)
        return s
    }
    return {
        servers,
        restore() {
            Hapi.server = realServer
        },
    }
}


/**
 * 暫時把Hapi.server換成包裝: 記錄設定, 強制改為127.0.0.1與指定之port(預設0, 由系統配發)後建立真實伺服器, 並於伺服器啟動完成時通知; 用於測試WComorHapiServer獨立啟動之端對端(不占固定埠)
 *
 * @param {Integer} [port=0] 輸入強制綁定之port, 給被占用之port可重現啟動失敗(EADDRINUSE), 預設0
 * @returns {{ servers: Array, started: Function, restore: Function }} started(n)回傳第n個伺服器啟動完成之Promise, 其值為`${uri}/api`之前綴uri
 */
function realHapiAtZero(port = 0) {
    let servers = []
    let waiters = []
    Hapi.server = function(cfg) {
        let s = realServer({ ...cfg, port, host: '127.0.0.1' })
        let i = servers.length
        let wait = {}
        wait.pm = new Promise(function(resolve) {
            wait.resolve = resolve
        })
        waiters[i] = wait
        let st = s.start.bind(s)
        s.start = async function() {
            await st()
            wait.resolve(s.info.uri)
        }
        servers.push({ cfg, server: s })
        return s
    }
    return {
        servers,
        started(n = 0) {
            return waiters[n].pm
        },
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
 * 建立收集器, 供傳入opt.funLog: 記錄每次呼叫之訊息與資訊, waitFor(n)於收到至少n則時resolve(逾時即reject, 以事件同步不以延時)
 *
 * @returns {{ msgs: Array, infos: Array, fn: Function, waitFor: Function }}
 */
function mkSink() {
    let msgs = []
    let infos = []
    let waiters = []
    return {
        msgs,
        infos,
        fn(msg, info) {
            msgs.push(msg)
            infos.push(info)
            for (let w of waiters.slice()) {
                if (msgs.length >= w.n) {
                    w.resolve()
                }
            }
        },
        waitFor(n, ms = 4000) {
            if (msgs.length >= n) {
                return Promise.resolve()
            }
            return new Promise(function(resolve, reject) {
                let w = { n }
                let t = setTimeout(function() {
                    waiters = waiters.filter((x) => x !== w)
                    reject(new Error(`expected ${n} messages, got ${msgs.length}`))
                }, ms)
                t.unref()
                w.resolve = function() {
                    clearTimeout(t)
                    waiters = waiters.filter((x) => x !== w)
                    resolve()
                }
                waiters.push(w)
            })
        },
    }
}


/**
 * 暫時把console.warn換成收集器(不輸出), 供斷言未給funLog時之警告出口; waitFor(n)同mkSink
 *
 * @returns {{ msgs: Array<String>, waitFor: Function, restore: Function }}
 */
function mockWarn() {
    let sink = mkSink()
    let w = console.warn
    console.warn = function(m) {
        sink.fn(String(m))
    }
    return {
        msgs: sink.msgs,
        waitFor: sink.waitFor,
        restore() {
            console.warn = w
        },
    }
}


export { startHost, post, collectUnhandled, fakeHapiServer, realHapiAtZero, occupyPort, mkSink, mockWarn, tick }
