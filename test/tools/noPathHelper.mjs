import net from 'node:net'
import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import Hapi from '@hapi/hapi'
import WComorHapiServer from '../../src/WComorHapiServer.mjs'
import { post } from './hapiHelper.mjs'


//本檔兼作子行程之進入檔: 伺服器置於子行程, 使其於某請求之後結束時不影響測試行程, 並可判定其是否仍在執行


//serve, 子行程: 依mode起伺服器並告知埠
async function serve(mode) {
    let opt = { authenticate: () => true, funcs: { ok: () => 1 }, funLog: () => {} }
    if (mode === 'standalone') {
        let srv = await new WComorHapiServer({ ...opt, port: 0, host: '127.0.0.1' })
        process.send({ port: srv.port })
        return
    }
    let server = Hapi.server({ port: 0, host: '127.0.0.1' })
    server.route({ method: 'GET', path: '/other', handler: () => 'other' })
    server.route({ method: 'POST', path: '/other', handler: () => 'other' })
    await new WComorHapiServer({ ...opt, serverHapi: server })
    await server.start()
    process.send({ port: server.info.port })
}


//raw, 以原始socket送一個不帶本體之請求, 讀至連線關閉
function raw(port, method, target) {
    return new Promise((resolve) => {
        let text = ''
        let s = net.connect(port, '127.0.0.1', () => {
            s.write(`${method} ${target} HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`)
        })
        s.on('data', (b) => {
            text += b.toString('utf8')
        })
        s.on('error', () => {})
        s.on('close', () => {
            resolve({ key: `${method} ${target}`, status: Number(text.slice(9, 12)), body: text.slice(text.indexOf('\r\n\r\n') + 4) })
        })
    })
}


//askNoPath, 逐一送出請求目標不含路徑之請求, 其後再送正常請求; 回傳各回覆與子行程是否已結束
async function askNoPath(mode) {
    let cp = fork(fileURLToPath(import.meta.url), ['noPathServe', mode], { env: { ...process.env, NODE_OPTIONS: '' }, execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'], windowsHide: true })
    let exited = false
    let closed = new Promise((resolve) => {
        cp.once('close', () => {
            exited = true
            resolve({ port: null })
        })
    })
    let killer = setTimeout(() => cp.kill(), 50000) //上限僅防懸置
    try {
        let { port } = await Promise.race([new Promise((resolve) => cp.once('message', resolve)), closed])
        let replies = []
        for (let method of ['GET', 'HEAD', 'POST', 'PUT', 'OPTIONS']) {
            for (let target of ['x://h.test', 'x://h.test?a=1']) {
                replies.push(await raw(port, method, target))
            }
        }
        let api = await post(`http://127.0.0.1:${port}/api`, { clientId: 'c1', token: 'tk', func: 'ok' }).then((r) => r.text, () => '')
        let other = mode === 'external' ? (await raw(port, 'GET', '/other')).body : null
        return { replies, api, other, exited }
    }
    finally {
        clearTimeout(killer)
        cp.kill()
        await closed
    }
}


if (process.argv[2] === 'noPathServe') {
    serve(process.argv[3])
}


export { askNoPath }
