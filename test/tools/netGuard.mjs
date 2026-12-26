import net from 'node:net'


//載入本檔即擋下非本機之連線, 以及對使用端預設網址(localhost:8080)之連線: 測試一律連自建之伺服器(port 0), 走到預設網址者即為錯誤
//被擋者以ENETGUARD錯誤結束並記錄; 各測試檔於頂層呼叫useNetGuard(), 有被擋之連線而未經takeBlocked取走者, 該案轉紅


let blocked = []
let connect0 = net.Socket.prototype.connect


//getTarget, 由connect之各種引數形式取得目標, 具名管道回傳null
function getTarget(args) {
    let a = Array.isArray(args[0]) ? args[0][0] : args[0]
    if (a === null || typeof a !== 'object') {
        a = { port: a, host: typeof args[1] === 'string' ? args[1] : undefined }
    }
    return a.path ? null : { host: a.host || 'localhost', port: Number(a.port) }
}


net.Socket.prototype.connect = function(...args) {
    let t = getTarget(args)
    if (t === null || (/^(127(\.\d+){3}|::1|localhost)$/.test(t.host) && t.port !== 8080)) {
        return connect0.apply(this, args)
    }
    blocked.push(`${t.host}:${t.port}`)
    process.nextTick(() => {
        this.destroy(Object.assign(new Error('blocked by the test net guard'), { code: 'ENETGUARD' }))
    })
    return this
}


/**
 * 取走並清空被擋之連線(供刻意走到預設網址之案驗證守門有效)
 *
 * @returns {Array<String>}
 */
function takeBlocked() {
    return blocked.splice(0)
}


/**
 * 於測試檔頂層呼叫, 該檔任一案有被擋之連線即轉紅
 */
function useNetGuard() {
    afterEach(function() {
        let bs = takeBlocked()
        if (bs.length > 0) {
            throw new Error(`blocked connections: ${bs.join(', ')}`)
        }
    })
}


export { takeBlocked, useNetGuard }
