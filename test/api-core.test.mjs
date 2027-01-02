//與共用核心(w-comor-core)之接線: 各檢查函數每次請求之呼叫次數、外部伺服器之判定、連線變更通知之失敗、請求本體之讀取
//規則帳本: sgud/rule/rulebook.md R39; rulebook_server.md R3、R4、R8、R12
import assert from 'assert/strict'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import { startHost, withBoot, post, settled, collectUnhandled, mkSink } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


useNetGuard()


let FN = 'w-comor-hapi WComorHapiServer'
let MODES = ['external', 'standalone']


//boom
function boom() {
    throw new Error('SECRET')
}


//NIL, 不是錯誤物件之拋出值
let NIL = null


describe('api-core: what this package does with w-comor-core', function() {

    beforeEach(function() {
        getOptReader.resetWarned()
    })

    for (let mode of MODES) {

        it(`${mode}: each request asks opt.authenticate and opt.filterFuncs once, and the hint about no verification is printed once`, async function() {
            let log = []
            let opt = {
                authenticate: (token) => log.push(`a ${token}`) > 0,
                filterFuncs: (token, names) => {
                    log.push(`f ${token}`)
                    return names
                },
                getUserIdByToken: (token) => {
                    log.push(`u ${token}`)
                    return 'id'
                },
                funcs: { who: (input, ctx) => ctx },
            }
            await withBoot(mode, opt, async function(url) {
                for (let [func, want] of [['who', ['a tk', 'f tk', 'u tk']], ['getFuncs', ['a tk', 'f tk']], ['none', ['a tk', 'f tk']]]) {
                    log.length = 0
                    await post(url, { token: 'tk', func })
                    assert.deepEqual(log, want, func)
                }
                assert.equal((await post(url, { token: 'tk', func: 'who' })).text, '{"output":{"userId":"id"}}')
            })
            let sink = mkSink()
            await withBoot(mode, { funLog: sink.fn, getUserIdByToken: () => 'id', funcs: {} }, async function(url) {
                await post(url, { func: 'getFuncs' })
                assert.deepEqual(sink.infos, [{ fn: FN, reason: 'noAuthenticate' }])
            })
        })

        it(`${mode}: opt.onClientChange that throws, rejects, or returns an object with only a then that rejects, whatever the value, never affects a request and leaves one record per call`, async function() {
            let rows = [
                ['throws', boom, 'Error'],
                ['rejects', async () => boom(), 'Error'],
                ['a then that rejects', () => ({ then: (resolve, reject) => reject(new TypeError('SECRET')) }), 'TypeError'],
                ['rejects with null', () => Promise.reject(null), undefined],
                ['throws null', () => {
                    throw NIL
                }, undefined],
            ]
            for (let [name, onClientChange, errType] of rows) {
                let sink = mkSink()
                let { unhandled } = await collectUnhandled(async function() {
                    await withBoot(mode, { authenticate: () => true, onClientChange, funLog: sink.fn, funcs: { f: () => 1 } }, async function(url) {
                        for (let i = 1; i <= 2; i++) {
                            assert.equal((await post(url, { token: 'tk', func: 'f' })).text, '{"output":1}', name)
                            await sink.waitFor(i * 2)
                        }
                    })
                })
                assert.deepEqual(unhandled, [], name)
                assert.deepEqual(sink.msgs, Array(4).fill(`[${FN}] onClientChange failed`), name)
                for (let info of sink.infos) {
                    assert.equal(info.reason, 'onClientChange', name)
                    if (errType !== undefined) {
                        assert.equal(info.errType, errType, name)
                    }
                    assert.equal(JSON.stringify(info).includes('SECRET'), false, name)
                }
            }
        })

    }

    it('opt.serverHapi that can not be read is refused like one that is not a hapi server; a false value is the same as not given', async function() {
        let getter = (k) => Object.defineProperty({ route: () => {}, ext: () => {} }, k, { get: boom })
        let { proxy, revoke } = Proxy.revocable({}, {})
        revoke()
        let rows = [
            { serverHapi: getter('route') },
            { serverHapi: getter('ext') },
            { serverHapi: proxy },
            { serverHapi: {} },
            { serverHapi: { route: () => {} } },
            { serverHapi: { ext: () => {} } },
            { serverHapi: 5 },
            Object.defineProperty({}, 'serverHapi', { enumerable: true, get: boom }),
        ]
        for (let opt of rows) {
            opt.port = 0
            opt.host = '127.0.0.1'
            opt.funLog = () => {}
            let r = await settled(new WComorHapiServer(opt))
            if (r.ok) {
                await r.v.close()
            }
            assert.equal(r.ok, false)
            assert.equal(r.e.message, 'invalid opt.serverHapi: must be a hapi server')
        }
        for (let serverHapi of [false, 0, '', null, undefined]) {
            let r = await settled(new WComorHapiServer({ serverHapi, port: 0, host: '127.0.0.1', funLog: () => {} }))
            assert.equal(r.ok, true)
            assert.ok(r.v.port > 0)
            await r.v.close()
        }
    })

    it('an external server whose extension replaces the body: what is not readable is answered like a body that is not JSON', async function() {
        let body = null
        let runs = 0
        let h = await startHost(async function(server) {
            server.ext('onPostAuth', (req, r) => {
                if (body !== null) {
                    req.payload = body.v
                }
                return r.continue
            })
            await new WComorHapiServer({ serverHapi: server, authenticate: () => true, funcs: { f: () => ++runs } })
        })
        try {
            assert.equal((await post(h.url, { token: 'tk', func: 'f' })).text, '{"output":1}')
            for (let v of [null, undefined, { toString: boom }, 'x', Buffer.from('{')]) {
                body = { v }
                let r = await post(h.url, { token: 'tk', func: 'f' })
                assert.deepEqual([r.status, r.text], [400, '{"output":{"err":"invalid request: must be a JSON object"},"reject":true}'])
            }
            assert.equal(runs, 1)
        }
        finally {
            await h.stop()
        }
    })

})
