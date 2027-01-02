//單次請求之元素數上限(opt.maxNodes): 元素數為字串以外之「{」「[」「,」之個數, 超過者不解析、不執行, 只使該次呼叫失敗
//規則帳本: sgud/rule/rulebook_server.md R37
import assert from 'assert/strict'
import zlib from 'node:zlib'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { remoteErr, errOf, boot, send, bearer, mkSink } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//只以低上限測試, 不造大量元素之訊息
useNetGuard()


let FN = 'w-comor-hapi WComorHapiServer'
let BASE = 3 //呼叫本身之元素數: {"clientId":…,"func":…,"input":…}
let LIMIT = 1000
let TOO_MANY = 'too many elements in message'
let LABEL = `[${FN}] execFunction (${TOO_MANY}) failed`


let closers = [] //本案之收尾函數


//start, 起伺服器並連上一個使用端, 回傳{ wo, url, sink }; 未給authenticate者一律通過
async function start(opt) {
    getOptReader.resetWarned()
    let sink = mkSink()
    let h = await boot('external', { authenticate: () => true, funLog: sink.fn, ...opt })
    closers.push(h.stop)
    let pm = new WComorHapiClient({ url: h.url, token: 'tk' })
    closers.push(() => pm.close())
    return { wo: await pm, url: h.url, sink }
}


//list, 恰占n個元素之輸入
function list(n) {
    return Array.from({ length: n }, () => 0)
}


//fail, 一次呼叫之失敗值(經errOf), 未失敗者為標記
function fail(pm) {
    return pm.then((v) => ({ resolved: v }), errOf)
}


describe('api-nodes: opt.maxNodes', function() {

    afterEach(async function() {
        for (let f of closers.splice(0).reverse()) {
            await f()
        }
    })

    it('a message with exactly the limit is accepted; with one more the call fails, its function does not run, one record without any content is left, and the next call works', async function() {
        let runs = 0
        let len = (v) => {
            runs++
            return v.length
        }
        let { wo, sink } = await start({ maxNodes: LIMIT, funcs: { len } })
        assert.equal(await wo.len(list(LIMIT - BASE)), LIMIT - BASE)
        assert.deepEqual([runs, sink.calls], [1, []])

        assert.deepEqual(await fail(wo.len([...list(LIMIT - BASE), 'MARK'])), remoteErr(TOO_MANY))
        assert.equal(runs, 1)
        assert.deepEqual(sink.msgs, [LABEL]) //只送一次, 不重試
        assert.deepEqual(sink.infos, [{ fn: FN, reason: 'execFunction', errType: 'Error' }])
        assert.equal(sink.calls[0][2].message, TOO_MANY)

        assert.equal(await wo.len([1]), 1)
        assert.deepEqual([runs, sink.calls.length], [2, 1])
    })

    it('brackets and commas inside strings are not counted, outside they are', async function() {
        let { wo, sink } = await start({ maxNodes: LIMIT, funcs: { len: (v) => v.length } })
        assert.equal(await wo.len('{[,"\\'.repeat(5000)), 25000)
        assert.equal(await wo.len(['{[,'.repeat(5000)]), 1)
        assert.deepEqual(sink.calls, [])
        for (let v of [list(LIMIT), Array(LIMIT).fill({}), { a: Array(LIMIT).fill([]) }]) {
            assert.deepEqual(await fail(wo.len(v)), remoteErr(TOO_MANY))
        }
    })

    it('other calls of the same client are not affected: one that is running completes, one sent together succeeds', async function() {
        let release = null
        let slow = () => new Promise((resolve) => {
            release = () => resolve('slow done')
        })
        let begun = null
        let begin = new Promise((resolve) => {
            begun = resolve
        })
        let { wo } = await start({
            maxNodes: LIMIT,
            funcs: {
                slow: () => {
                    begun()
                    return slow()
                },
                echo: (v) => v,
            },
        })
        let pm = wo.slow()
        await begin
        assert.deepEqual(await Promise.all([fail(wo.echo(list(LIMIT))), wo.echo('ok')]), [remoteErr(TOO_MANY), 'ok'])
        release()
        assert.equal(await pm, 'slow done')
    })

    it('when it is not given, or is not a positive integer, the limit is 5000000; the latter is hinted once when opt.debug is true', async function() {
        for (let maxNodes of [undefined, null, 0, -1, 1.5, '', 'x', NaN, Infinity, true, [5], {}]) {
            let { wo, sink } = await start({ maxNodes, debug: true, funcs: { len: (v) => v.length } })
            assert.equal(await wo.len(list(3000)), 3000, String(maxNodes))
            assert.deepEqual(sink.msgs, maxNodes === undefined || maxNodes === null ? [] : [`[${FN}] invalid opt.maxNodes: must be a positive integer, using default 5000000`], String(maxNodes))
        }

        //對照: 有效之值(整數字串亦可)不提示而生效
        for (let maxNodes of [LIMIT, String(LIMIT)]) {
            let { wo, sink } = await start({ maxNodes, debug: true, funcs: { len: (v) => v.length } })
            assert.deepEqual(await fail(wo.len(list(3000))), remoteErr(TOO_MANY))
            assert.deepEqual(sink.msgs, [LABEL])
        }
    })

    it('the reply is HTTP 200 whatever the request carries, and a compressed body is counted after it is decompressed', async function() {
        let runs = 0
        let { url, sink } = await start({ maxNodes: LIMIT, funcs: { f: () => ++runs } })
        let many = JSON.stringify(list(LIMIT))
        let bodies = [`{"func":"f","input":${many}}`, `{"_id":"i","func":"f","input":${many}}`, JSON.stringify(list(LIMIT + 1))]
        for (let body of bodies) {
            for (let gz of [false, true]) {
                let r = await send(url, {
                    headers: { 'content-type': 'application/json', ...bearer('tk'), ...(gz ? { 'content-encoding': 'gzip' } : {}) },
                    body: gz ? zlib.gzipSync(body) : body,
                })
                assert.deepEqual([r.status, r.text], [200, `{"output":{"err":"${TOO_MANY}"},"reject":true}`])
            }
        }
        assert.equal(runs, 0)
        assert.deepEqual(sink.msgs, Array(6).fill(LABEL))
    })

    it('a request without a valid token is refused before its elements are counted', async function() {
        let { url, sink } = await start({ maxNodes: LIMIT, authenticate: (token) => token === 'tk', funcs: {} })
        let r = await send(url, { headers: { 'content-type': 'application/json', ...bearer('other') }, body: JSON.stringify(list(LIMIT + 1)) })
        assert.equal(r.status, 401)
        assert.deepEqual(sink.calls, [])
        r = await send(url, { headers: { 'content-type': 'application/json', ...bearer('tk') }, body: JSON.stringify(list(LIMIT + 1)) })
        assert.equal(r.status, 200)
        assert.deepEqual(sink.msgs, [LABEL])
    })

})
