import { fork } from 'node:child_process'
import { fileURLToPath } from 'node:url'


/**
 * 以子行程執行一支測試工具檔, 取其以process.send回報之第一則訊息, 隨後結束該子行程
 *
 * @param {String} url 輸入該檔之import.meta.url
 * @param {Array<String>} args 輸入引數, 第一個為該檔用以辨識子行程之名稱
 * @returns {Promise<*>} 子行程未回報即結束者拋錯
 */
async function forkResult(url, args) {
    let cp = fork(fileURLToPath(url), args, { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true })
    let text = ''
    cp.stderr.on('data', (b) => {
        text += b.toString('utf8')
    })
    let closed = new Promise((resolve) => cp.once('close', () => resolve(null)))
    let killer = setTimeout(() => cp.kill(), 50000) //上限僅防懸置
    try {
        let r = await Promise.race([new Promise((resolve) => cp.once('message', resolve)), closed])
        if (r === null) {
            throw new Error(`the child ended without a result: ${text.slice(0, 500)}`)
        }
        return r
    }
    finally {
        clearTimeout(killer)
        cp.kill()
        await closed
    }
}


export { forkResult }
