import assert from 'node:assert/strict'
import { mock } from 'node:test'
import axios from 'axios'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { DISCONNECTED, remoteErr, errOf, tick } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//本檔以axios之自訂adapter攔截請求(不連網, 不綁埠), 逐筆記錄請求之url、內容與標頭所帶之token
//用戶端失敗後固定1000ms以setTimeout重連, 以node:test之mock.timers換掉setTimeout, 使重連計時器不外溢到其他案
useNetGuard()


//connErr, 模擬連線失敗之錯誤: axios於請求已建立而連線失敗時帶有request
function connErr(msg) {
    return Object.assign(new Error(msg), { request: {} })
}


//mkAdapter, handler(data, n)回傳回應之data(物件), 拋出connErr()則視為連線失敗; handler回傳永不resolve之Promise可使請求懸置
function mkAdapter(handler) {
    let reqs = []
    let fn = async function(config) {
        let data = JSON.parse(config.data)
        let m = /^Bearer (\S+)$/.exec(config.headers.get('Authorization'))
        reqs.push({ url: config.url, data, token: decodeURIComponent(m[1]) })
        let r = await handler(data, reqs.length)
        return { data: r, status: 200, statusText: 'OK', headers: {}, config, request: {} }
    }
    return { fn, reqs }
}


//hang
function hang() {
    return new Promise(function() {})
}


//getFuncsAns
function getFuncsAns(funcs) {
    return { output: { sys: 'sys', funcs } }
}


describe('WComorHapiClient', function() {

    let adapter0
    beforeEach(function() {
        adapter0 = axios.defaults.adapter
        mock.timers.enable({ apis: ['setTimeout'] })
    })
    afterEach(function() {
        mock.timers.reset()
        axios.defaults.adapter = adapter0
    })

    describe('opt reading (CH1)', function() {

        it('an empty frozen opt works: default url and token are used, opt is not written', async function() {
            let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
            axios.defaults.adapter = fn
            let opt = Object.freeze({})
            let wo = await new WComorHapiClient(opt)
            assert.deepEqual(wo, {})
            assert.equal(reqs.length, 1)
            assert.equal(reqs[0].url, 'http://localhost:8080/api')
            assert.equal(reqs[0].token, '*')
            assert.deepEqual(Object.keys(reqs[0].data).sort(), ['clientId', 'func', 'input']) //本文不含token
            assert.equal(reqs[0].data.func, 'getFuncs')
            assert.deepEqual(Object.keys(opt), [])
        })

        it('a given url is used and opt keeps exactly the keys the caller gave', async function() {
            let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
            axios.defaults.adapter = fn
            let opt = { url: 'http://127.0.0.1:9/x' }
            await new WComorHapiClient(opt)
            assert.equal(reqs[0].url, 'http://127.0.0.1:9/x')
            assert.equal(reqs[0].token, '*')
            assert.deepEqual(opt, { url: 'http://127.0.0.1:9/x' })
        })

        it('url and token that are given are used as they are', async function() {
            let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
            axios.defaults.adapter = fn
            await new WComorHapiClient({ url: 'http://127.0.0.1:9/rpc', token: 'my-token' })
            assert.equal(reqs[0].url, 'http://127.0.0.1:9/rpc')
            assert.equal(reqs[0].token, 'my-token')
            assert.ok(!('token' in reqs[0].data))
        })

        it('opt not given (no argument, undefined, null) means defaults', async function() {
            for (let make of [() => new WComorHapiClient(), () => new WComorHapiClient(undefined), () => new WComorHapiClient(null)]) {
                let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
                axios.defaults.adapter = fn
                await make()
                assert.equal(reqs[0].url, 'http://localhost:8080/api')
                assert.equal(reqs[0].token, '*')
            }
        })

        it('a url that is undefined or null takes the default', async function() {
            for (let v of [null, undefined]) {
                let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
                axios.defaults.adapter = fn
                await new WComorHapiClient({ url: v })
                assert.equal(reqs[0].url, 'http://localhost:8080/api', `url ${JSON.stringify(v)}`)
            }
        })

        it('a token that is undefined or null takes the default', async function() {
            for (let v of [null, undefined]) {
                let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
                axios.defaults.adapter = fn
                await new WComorHapiClient({ token: v })
                assert.equal(reqs[0].token, '*', `token ${JSON.stringify(v)}`)
            }
        })

        it('an invalid token: the promise rejects, no request is sent, no reconnect timer is started, no other key is read', async function() {
            let bad = ['', 0, 123, true, false, {}, [], () => 'tk', 'a\uD800', '\uDC00b', 'x\uD800y']
            for (let v of bad) {
                let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
                axios.defaults.adapter = fn
                let reads = []
                let reconns = 0
                let errs = []
                let opt = {
                    token: v,
                    get url() {
                        reads.push('url')
                        return 'http://127.0.0.1:9/api'
                    },
                    get error() {
                        reads.push('error')
                        return (e) => errs.push(e)
                    },
                    get reconn() {
                        reads.push('reconn')
                        return () => reconns++
                    },
                }
                let p = null
                assert.doesNotThrow(() => {
                    p = new WComorHapiClient(opt)
                })
                let e = await p.then(() => null, (err) => err)
                assert.ok(e instanceof Error, `token ${String(v)}`)
                assert.equal(e.message, 'invalid opt.token: must be a non-empty well-formed string')
                mock.timers.tick(60000)
                await tick()
                await tick()
                assert.deepEqual(reqs, [], `token ${String(v)}`)
                assert.deepEqual(reads, [], `token ${String(v)}`)
                assert.equal(reconns, 0)
                assert.deepEqual(errs, [])
            }
        })

        it('token is read before the other keys', async function() {
            let { fn } = mkAdapter(() => getFuncsAns([]))
            axios.defaults.adapter = fn
            let reads = []
            let opt = {}
            for (let k of ['url', 'error', 'reconn', 'token']) { //定義順序刻意把token放最後
                Object.defineProperty(opt, k, {
                    enumerable: true,
                    get() {
                        reads.push(k)
                        return k === 'token' ? 'tk' : undefined
                    },
                })
            }
            await new WComorHapiClient(opt)
            assert.equal(reads[0], 'token')
            assert.deepEqual(reads.slice().sort(), ['error', 'reconn', 'token', 'url']) //每鍵一次
        })

        it('opt that is not a plain object: the promise rejects and nothing is sent', async function() {
            for (let v of [[], ['tk'], 5, 'tk', true, new Map(), new (class Cfg {})(), () => {}]) {
                let { fn, reqs } = mkAdapter(() => getFuncsAns([]))
                axios.defaults.adapter = fn
                let e = await new WComorHapiClient(v).then(() => null, (err) => err)
                assert.equal(e && e.message, 'invalid opt: must be a readable object', String(v))
                mock.timers.tick(60000)
                assert.deepEqual(reqs, [])
            }
        })

        it('opt.debug=true with funLog reports an invalid key without throwing', async function() {
            let { fn } = mkAdapter(() => getFuncsAns([]))
            axios.defaults.adapter = fn
            getOptReader.resetWarned()
            let msgs = []
            await new WComorHapiClient({ debug: true, funLog: (m) => msgs.push(m), url: 'http://127.0.0.1:9/api', token: 'tk', error: 5, reconn: 5, mode: 'x' })
            assert.deepEqual(msgs.sort(), [
                '[w-comor-hapi WComorHapiClient] invalid opt.error: must be a function, using default none',
                '[w-comor-hapi WComorHapiClient] invalid opt.mode: unknown option, ignored',
                '[w-comor-hapi WComorHapiClient] invalid opt.reconn: must be a function, using default none',
            ])
        })

        it('clientId is the same within one client and differs between clients', async function() {
            let { fn, reqs } = mkAdapter((d) => (d.func === 'getFuncs' ? getFuncsAns(['add']) : { output: 1 }))
            axios.defaults.adapter = fn
            let wo = await new WComorHapiClient({})
            await wo.add({})
            let wo2 = await new WComorHapiClient({})
            await wo2.add({})
            assert.equal(typeof reqs[0].data.clientId, 'string')
            assert.ok(reqs[0].data.clientId !== '')
            assert.equal(reqs[1].data.clientId, reqs[0].data.clientId)
            assert.notEqual(reqs[2].data.clientId, reqs[0].data.clientId)
            assert.equal(reqs[3].data.clientId, reqs[2].data.clientId)
        })

    })

    describe('funcs binding (CH2)', function() {

        it('funcs array binds functions (dotted names become nested); a call sends func, input and token', async function() {
            let { fn, reqs } = mkAdapter((d) => (d.func === 'getFuncs' ? getFuncsAns(['add', 'group.plus']) : { output: d.func }))
            axios.defaults.adapter = fn
            let wo = await new WComorHapiClient({ url: 'http://127.0.0.1:9/api', token: 'tk' })
            assert.equal(typeof wo.add, 'function')
            assert.equal(typeof wo.group.plus, 'function')
            assert.equal(await wo.group.plus({ p1: 1 }), 'group.plus')
            let last = reqs[reqs.length - 1]
            assert.equal(last.data.func, 'group.plus')
            assert.deepEqual(last.data.input, { p1: 1 })
            assert.equal(last.token, 'tk')
            assert.ok(!('token' in last.data))
        })

        it('an empty funcs array is valid and resolves an empty object', async function() {
            let { fn } = mkAdapter(() => getFuncsAns([]))
            axios.defaults.adapter = fn
            let wo = await new WComorHapiClient({})
            assert.deepEqual(wo, {})
        })

        //answers: 第1次回應為ans(原樣, 不經getFuncsAns), 其後懸置; funcs不是陣列, 或sys不是'sys', 皆不綁定
        let badAnswers = [
            ...[['string', 'ab'], ['object with length', { length: 2 }], ['number', 5], ['null', null], ['undefined', undefined]].map(([title, funcs]) => [`funcs as ${title}`, getFuncsAns(funcs)]),
            ['sys missing (funcs is a valid array)', { output: { funcs: ['add'] } }],
            ['sys not "sys" (funcs is a valid array)', { output: { sys: 'SYS', funcs: ['add'] } }],
            ['no output', {}],
        ]
        for (let [title, ans] of badAnswers) {
            it(`${title} is not bound: error callback gets an unknown error and the client does not resolve`, async function() {
                let errs = []
                let { fn, reqs } = mkAdapter((d, n) => (n === 1 ? ans : hang()))
                axios.defaults.adapter = fn
                let settled = false
                let pm = new WComorHapiClient({ error: (e) => errs.push(e) })
                pm.then(() => {
                    settled = true
                })
                await tick()
                await tick()
                await tick()
                assert.deepEqual(errs.map(errOf), [remoteErr()])
                assert.equal(settled, false)
                assert.equal(reqs.length, 1)
            })
        }

    })

    describe('error and reconnect (unchanged)', function() {

        it('a failed connection calls error with a fixed message, then reconnects after 1000ms and can succeed', async function() {
            let errs = []
            let reconns = 0
            let { fn, reqs } = mkAdapter((d, n) => {
                if (n === 1) {
                    throw connErr('ECONNREFUSED 127.0.0.1:9')
                }
                return getFuncsAns(['add'])
            })
            axios.defaults.adapter = fn
            let settled = false
            let pm = new WComorHapiClient({ error: (e) => errs.push(e), reconn: () => reconns++ })
            pm.then(() => {
                settled = true
            })
            await tick()
            await tick()
            await tick()
            assert.deepEqual(errs.map(errOf), [DISCONNECTED])
            assert.equal(reconns, 0)
            assert.equal(settled, false)
            mock.timers.tick(999)
            assert.equal(reconns, 0)
            mock.timers.tick(1)
            assert.equal(reconns, 1)
            let wo = await pm
            assert.equal(typeof wo.add, 'function')
            assert.equal(reqs.length, 2)
        })

        it('error and reconn that are not functions are skipped', async function() {
            let { fn, reqs } = mkAdapter((d, n) => {
                if (n === 1) {
                    throw connErr('down')
                }
                return getFuncsAns([])
            })
            axios.defaults.adapter = fn
            let pm = new WComorHapiClient({ error: 'x', reconn: 5 })
            await tick()
            await tick()
            await tick()
            mock.timers.tick(1000)
            await pm
            assert.equal(reqs.length, 2)
        })

    })

    describe('call result (function rejection)', function() {

        function setup(answer) {
            let { fn } = mkAdapter((d) => (d.func === 'getFuncs' ? getFuncsAns(['add']) : answer))
            axios.defaults.adapter = fn
            return new WComorHapiClient({})
        }

        it('a result with reject:true rejects with an Error that carries the message, name and code of the output', async function() {
            let wo = await setup({ reject: true, output: { err: 'x', name: 'Error', code: 'E_X' } })
            let e = await wo.add({}).then(() => null, (err) => err)
            assert.ok(e instanceof Error)
            assert.deepEqual(errOf(e), remoteErr('x', { remoteName: 'Error', remoteCode: 'E_X' }))
        })

        it('a result without reject:true resolves the output (reject must be exactly true)', async function() {
            for (let rj of [undefined, false, 'true', 1, null]) {
                let wo = await setup({ reject: rj, output: { err: 'denied' } })
                assert.deepEqual(await wo.add({}), { err: 'denied' }, `reject ${JSON.stringify(rj)}`)
            }
            let wo2 = await setup({ output: 7 })
            assert.equal(await wo2.add({}), 7)
            let wo3 = await setup({})
            assert.equal(await wo3.add({}), undefined)
        })

        it('an http error answer that is not one of this package rejects with an unknown error, a connection failure with a fixed message', async function() {
            let { fn } = mkAdapter((d) => {
                if (d.func === 'getFuncs') {
                    return getFuncsAns(['add', 'down'])
                }
                if (d.func === 'add') {
                    let err = new Error('Request failed with status code 500')
                    err.response = { data: { statusCode: 500, error: 'Internal Server Error' } }
                    throw err
                }
                throw new Error('socket hang up')
            })
            axios.defaults.adapter = fn
            let wo = await new WComorHapiClient({})
            let e1 = await wo.add({}).then(() => null, (err) => err)
            assert.deepEqual(errOf(e1), remoteErr())
            let e2 = await wo.down({}).then(() => null, (err) => err)
            assert.deepEqual(errOf(e2), DISCONNECTED)
        })

    })

})
