import http from 'node:http'
import WComorHapiClient from '../../src/WComorHapiClient.mjs'
import { DENY, errOf, settled, until } from './hapiHelper.mjs'
import { forkResult } from './forkHelper.mjs'


//本檔兼作子行程之進入檔: 使用端之opt.error、opt.reconn拋錯者成為未捕捉之例外, 於測試行程內會使測試失敗, 故置於子行程並以uncaughtException收下; 重試之1000ms實際等待


//startServer, 依路徑各自計次之替身伺服器: 取名單第1次為驗證不通過, 第2次為形狀不符, 其後為正常; add為兩數之和
async function startServer() {
    let gets = {}
    let srv = http.createServer(function(req, res) {
        let text = ''
        req.on('data', (b) => {
            text += b
        })
        req.on('end', () => {
            let { func, input } = JSON.parse(text)
            let n = 0
            if (func === 'getFuncs') {
                gets[req.url] = (gets[req.url] || 0) + 1
                n = gets[req.url]
            }
            res.statusCode = n === 1 ? 401 : 200
            res.setHeader('content-type', 'application/json')
            res.end(n === 1 ? DENY : JSON.stringify({ output: n === 0 ? input.p1 + input.p2 : n === 2 ? {} : { sys: 'sys', funcs: ['add'] } }))
        })
    })
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
    return { gets, base: `http://127.0.0.1:${srv.address().port}` }
}


//start, 建立使用端: 名為at之回呼被呼叫時, 依does先關閉(含close)再拋錯(含throw), 所拋之值第1次為Error, 其後為一般物件
function start(base, { at, does }) {
    let path = `/${at}/${does.join('-')}`
    let c = { path, events: [], thrown: [] }
    let on = (name) => (...args) => {
        c.events.push([name, ...args.map(errOf)])
        if (name !== at) {
            return
        }
        if (does.includes('close')) {
            c.pm.close()
        }
        if (does.includes('throw')) {
            let err = c.thrown.length === 0 ? new Error('from the callback') : { text: 'from the callback' }
            c.thrown.push(err)
            throw err
        }
    }
    c.pm = new WComorHapiClient({ url: base + path, token: 'tk', error: on('error'), reconn: on('reconn') })
    return c
}


//runCases, 子行程: 各案同時進行; 有關閉者先起, 於其餘各案皆重試2次並連上之後才取結果, 故其間若仍有回呼或重連必已發生
async function runCases(cases) {
    let seen = []
    process.on('uncaughtException', (err, origin) => seen.push({ err, origin }))
    let { gets, base } = await startServer()
    let items = cases
        .map((v, i) => ({ i, closes: v.does.includes('close') }))
        .sort((a, b) => b.closes - a.closes)
        .map((v) => ({ ...v, c: start(base, cases[v.i]) }))
    let rows = []
    for (let { i, closes, c } of items.toReversed()) {
        let r = await settled(c.pm, closes ? 0 : 20000) //上限僅防懸置
        rows[i] = { connected: r.ok === true, sum: r.ok ? await r.v.add({ p1: 1, p2: 2 }) : null }
    }
    let n = items.reduce((sum, { c }) => sum + c.thrown.length, 0)
    await until(() => seen.length >= n, 'the thrown values').catch(() => {}) //未浮現者由surfaced看出
    for (let { i, c } of items) {
        let own = seen.filter((v) => c.thrown.includes(v.err))
        Object.assign(rows[i], {
            events: c.events,
            gets: gets[c.path],
            surfaced: own.map((v) => ({ origin: v.origin, nth: c.thrown.indexOf(v.err) + 1 })), //以同一個物件比對
        })
    }
    return { rows, others: seen.length - rows.reduce((sum, v) => sum + v.surfaced.length, 0) }
}


/**
 * 於子行程以各案之回呼建立使用端(真實HTTP, 只連127.0.0.1)
 *
 * @param {Array<{at: String, does: Array<String>}>} cases 輸入各案, at為'error'或'reconn', does為該回呼內依序所做之事('close'、'throw')
 * @returns {Promise<{rows: Array<{connected: Boolean, sum: Number, events: Array, gets: Integer, surfaced: Array<{origin: String, nth: Integer}>}>, others: Integer}>} rows依cases之次序, events為回呼名稱與引數, gets為取名單之請求數, surfaced為未捕捉之例外中屬該案所拋之同一個值者(nth為第幾次所拋), others為不屬任一案者之數
 */
function runInChild(cases) {
    return forkResult(import.meta.url, ['runCases', JSON.stringify(cases)])
}


if (process.argv[2] === 'runCases') {
    runCases(JSON.parse(process.argv[3])).then((r) => process.send(r))
}


export { runInChild }
