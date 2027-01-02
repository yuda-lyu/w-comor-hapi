import assert from 'node:assert/strict'
import axios from 'axios'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { remoteErr, errOf, tick, until, settled, withBoot, post } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//本檔驗關閉途中之重入、關閉前後之通知: 伺服端為真實HTTP請求(127.0.0.1, port 0), 使用端以自訂adapter控制先後
//規則帳本: sgud/rule/rulebook.md
useNetGuard()


describe('close called again while closing, and notifications around close', function() {

    for (let mode of ['external', 'standalone']) {

        describe(`WComorHapiServer(${mode}) close() inside onClientChange`, function() {

            it('called again by the notification that comes while closing: the same promise, it completes, the last notification is an empty list, the running call finishes', async function() {
                let ns = []
                let inner = []
                let on = false
                let release = null
                let srv = null
                let opt = {
                    authenticate: () => true,
                    onClientChange: (clients) => {
                        ns.push(clients.length)
                        if (on) {
                            inner.push(srv.close())
                        }
                    },
                    funcs: {
                        slow: () => new Promise((resolve) => {
                            release = () => resolve('done')
                        }),
                    },
                }
                await withBoot(mode, opt, async function(url, h) {
                    srv = h.srv
                    let pm = post(url, { token: 'tk', clientId: 'c1', func: 'slow' })
                    await until(() => release !== null)
                    on = true
                    let p = srv.close()
                    release()
                    assert.equal((await pm).text, '{"output":"done"}')
                    assert.deepEqual(await settled(p), { ok: true, v: undefined })
                    assert.deepEqual(ns, [1, 0])
                    assert.deepEqual(inner.map((v) => v === p), [true])
                    assert.equal(srv.close(), p)
                })
            })

            it('called by the notification of the first request: it completes, that request is answered, the service is closed', async function() {
                let ns = []
                let ps = []
                let srv = null
                let opt = {
                    authenticate: () => true,
                    onClientChange: (clients) => {
                        ns.push(clients.length)
                        ps.push(srv.close())
                    },
                    funcs: { f: () => 'ok' },
                }
                await withBoot(mode, opt, async function(url, h) {
                    srv = h.srv
                    let r = await post(url, { token: 'tk', clientId: 'c1', func: 'f' })
                    assert.equal(r.text, '{"output":"ok"}')
                    assert.equal(ps.length, 2)
                    assert.equal(ps[0], ps[1])
                    assert.deepEqual(await settled(ps[0]), { ok: true, v: undefined })
                    assert.deepEqual(ns, [1, 0])
                    let again = await settled(post(url, { token: 'tk', func: 'f' }))
                    assert.deepEqual([again.ok, again.ok && again.v.status], mode === 'external' ? [true, 503] : [false, false])
                })
            })

        })

    }

    describe('WComorHapiClient', function() {

        let adapter0
        beforeEach(function() {
            adapter0 = axios.defaults.adapter
        })
        afterEach(function() {
            axios.defaults.adapter = adapter0
        })

        //mkClient, 以替身回覆body建立使用者端; closeAt為'reply'者於回覆已交付本套件而尚未處理時關閉, 為null者不關閉
        function mkClient(body, closeAt) {
            let st = { errs: [], reconns: 0, reqs: 0, state: 'pending' }
            axios.defaults.adapter = async function(config) {
                st.reqs += 1
                let { output, ...data } = body
                Object.defineProperty(data, 'output', {
                    enumerable: true,
                    get() {
                        if (closeAt === 'reply') {
                            queueMicrotask(() => st.pm.close())
                        }
                        return output
                    },
                })
                return { data, status: 200, statusText: 'OK', headers: {}, config, request: {} }
            }
            st.pm = new WComorHapiClient({
                url: 'http://127.0.0.1:9/api',
                token: 'tk',
                error: (e) => st.errs.push(errOf(e)),
                reconn: () => {
                    st.reconns += 1
                },
            })
            st.pm.then(() => {
                st.state = 'resolved'
            }, () => {
                st.state = 'rejected'
            })
            return st
        }

        async function settle(n = 20) {
            for (let i = 0; i < n; i++) {
                await tick()
            }
        }

        let rows = [
            ['a refusal', { output: { err: 'x' }, reject: true }, ['pending', [remoteErr('x')]]],
            ['a reply that is not a list', { output: { sys: 'sys', funcs: 'abc' } }, ['pending', [remoteErr()]]],
            ['a list', { output: { sys: 'sys', funcs: ['f'] } }, ['resolved', []]],
        ]
        for (let [name, body, want] of rows) {
            it(`closed right after ${name} has arrived: opt.error and opt.reconn are not called, the promise stays pending, nothing is sent later`, async function() {
                let st = mkClient(body, 'reply')
                await settle()
                assert.deepEqual([st.state, st.errs, st.reconns, st.reqs], ['pending', [], 0, 1])
                assert.deepEqual(await settled(st.pm.close()), { ok: true, v: undefined })
            })

            it(`closed right after ${name} has arrived: no timer is set`, async function() {
                let sets = []
                let setTimeout0 = globalThis.setTimeout
                globalThis.setTimeout = function(fn, ms, ...args) {
                    sets.push(ms)
                    return setTimeout0(fn, ms, ...args)
                }
                try {
                    mkClient(body, 'reply')
                    await settle()
                }
                finally {
                    globalThis.setTimeout = setTimeout0
                }
                assert.deepEqual(sets, [])
            })

            it(`in contrast, ${name} without closing: ${want[0]}, opt.error ${want[1].length} time(s)`, async function() {
                let st = mkClient(body, null)
                await settle()
                assert.deepEqual([st.state, st.errs], want)
                await st.pm.close()
            })
        }

        it('called again by the rejection of a running call and by an abort listener: the same promise, it completes', async function() {
            let inner = []
            let pm = null
            axios.defaults.adapter = function(config) {
                if (JSON.parse(config.data).func === 'getFuncs') {
                    return Promise.resolve({ data: { output: { sys: 'sys', funcs: ['f'] } }, status: 200, statusText: 'OK', headers: {}, config, request: {} })
                }
                return new Promise(function(resolve, reject) {
                    config.signal.addEventListener('abort', () => {
                        inner.push(pm.close())
                        reject(new Error('aborted'))
                    })
                })
            }
            pm = new WComorHapiClient({ url: 'http://127.0.0.1:9/api', token: 'tk' })
            let wo = await pm
            let r = settled(wo.f().catch((err) => {
                inner.push(pm.close())
                throw err
            }))
            await settle(2)
            let p = pm.close()
            assert.equal((await r).e.code, 'W_COMOR_CLOSED')
            assert.deepEqual(await settled(p), { ok: true, v: undefined })
            assert.deepEqual(inner.map((v) => v === p), [true, true])
            assert.equal(pm.close(), p)
        })

    })

})
