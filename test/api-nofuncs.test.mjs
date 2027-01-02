import assert from 'node:assert/strict'
import { mock } from 'node:test'
import axios from 'axios'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { remoteErr, errOf, tick, until, withBoot, mockWarn } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//本檔驗使用端尚未取得函數名單時: 取得名單失敗而沒有可用之opt.error時之警告(規則帳本R31), 與任何失敗皆重試而建構之Promise不落定(R32)
//重試之1000ms以mock.timers推進, 不實際等待
useNetGuard()


let TAG = 'w-comor-hapi WComorHapiClient'
let INFO = { fn: TAG, reason: 'invalid', key: 'error' }
let INVALID = [`[${TAG}] invalid opt.error: must be a function, using default none`, INFO]
let NO_LIST = [`[${TAG}] invalid opt.error: must be a function to receive why the function list can not be obtained, using default none`, INFO]
let MARK = 'MARK-remote-text' //放於對端之文字與token, 不得出現於警告


//httpErr, 模擬HTTP失敗之錯誤; 未給status者為連線失敗
function httpErr(status, data) {
    return Object.assign(new Error('http'), { request: {}, ...(status ? { response: { status, data } } : {}) })
}


describe('WComorHapiClient without a function list', function() {

    let adapter0
    let made = []

    beforeEach(function() {
        adapter0 = axios.defaults.adapter
        mock.timers.enable({ apis: ['setTimeout'] })
        getOptReader.resetWarned() //警告每行程一次, 各案前重設
    })

    afterEach(async function() {
        await Promise.all(made.splice(0).map((pm) => pm.close()))
        mock.timers.reset()
        axios.defaults.adapter = adapter0
        getOptReader.resetWarned()
    })

    //settle, 讓出事件迴圈, 供否定斷言之前讓後續步驟執行完畢
    async function settle() {
        for (let i = 0; i < 20; i++) {
            await tick()
        }
    }

    //failTimes, 建立使用端並取得名單失敗times次(每秒重試一次), 其間未落定; handler回傳本文, 拋錯者即請求失敗; 使用端放於made, 不回傳(由async函數回傳則會等待其落定)
    async function failTimes(handler, opt, times) {
        let n = 0
        axios.defaults.adapter = async function(config) {
            n += 1
            return { data: await handler(config), status: 200, statusText: 'OK', headers: {}, config, request: {} }
        }
        let pm = new WComorHapiClient({ url: 'http://127.0.0.1:9/api', token: MARK, ...opt })
        made.push(pm)
        let settled = false
        pm.then(() => {
            settled = true
        }, () => {
            settled = true
        })
        for (let i = 1; i <= times; i++) {
            await until(() => n === i)
            await settle()
            assert.equal(settled, false)
            if (i < times) {
                mock.timers.tick(1000)
            }
        }
        assert.equal(n, times)
    }

    //refuse, 對端拒絕, 其文字不得出現於警告
    function refuse() {
        throw httpErr(401, { output: { err: MARK }, reject: true })
    }

    describe('without a usable opt.error: exactly one warning when opt.debug is true', function() {

        for (let times of [1, 3]) {
            for (let debug of [true, false, undefined, 'true']) {
                for (let [name, given, warns] of [
                    ['not given', {}, [NO_LIST]],
                    ['undefined', { error: undefined }, [NO_LIST]],
                    ['given but invalid', { error: MARK }, [INVALID, NO_LIST]],
                ]) {
                    let expected = debug === true ? warns : []
                    it(`opt.debug ${JSON.stringify(debug)}, opt.error ${name}, ${times} failure(s): ${expected.length} warning(s)`, async function() {
                        let logs = []
                        await failTimes(refuse, { debug, ...given, funLog: (...args) => logs.push(args) }, times)
                        assert.deepEqual(logs, expected)
                    })
                }
            }
            it(`control: opt.debug true and a function given, ${times} failure(s): it is called ${times} time(s) and nothing is warned`, async function() {
                let logs = []
                let errs = []
                await failTimes(refuse, { debug: true, error: (err) => errs.push(err), funLog: (...args) => logs.push(args) }, times)
                assert.deepEqual([logs, errs.map(errOf)], [[], Array(times).fill(remoteErr(MARK))])
            })
        }

        it('without opt.funLog it goes to console.warn; without opt.debug nothing is printed', async function() {
            let con = mockWarn()
            try {
                await failTimes(refuse, { debug: true }, 2)
                assert.deepEqual(con.calls, [[NO_LIST[0]]])
                getOptReader.resetWarned() //未重設者, 其後不輸出只因警告已給過一次
                await failTimes(refuse, {}, 1)
            }
            finally {
                con.restore()
            }
            assert.deepEqual(con.calls, [[NO_LIST[0]]])
        })

        for (let [name, handler] of [
            ['no connection', () => {
                throw httpErr()
            }],
            ['an answer that is not a list', () => '<html></html>'],
        ]) {
            it(`every kind of failure to get the list is warned: ${name}`, async function() {
                let logs = []
                await failTimes(handler, { debug: true, funLog: (...args) => logs.push(args) }, 2)
                assert.deepEqual(logs, [NO_LIST])
            })
        }

        it('the retry is already scheduled when the warning is given: closing inside opt.funLog clears it', async function() {
            let logs = []
            let ran = 0 //到時而執行之計時器數
            let st = globalThis.setTimeout
            globalThis.setTimeout = (f, ...args) => st(() => {
                ran++
                f()
            }, ...args)
            try {
                await failTimes(refuse, {
                    debug: true,
                    funLog: (...args) => {
                        logs.push(args)
                        made[0].close()
                    },
                }, 1)
                mock.timers.tick(20000)
                await settle()
            }
            finally {
                globalThis.setTimeout = st
            }
            assert.deepEqual([ran, logs], [0, [NO_LIST]])
        })

        it('a url that can not be used is refused by the promise, not warned', async function() {
            axios.defaults.adapter = 'http'
            let logs = []
            let pm = new WComorHapiClient({ url: 'ftp://127.0.0.1:9/api', debug: true, funLog: (...args) => logs.push(args) })
            await assert.rejects(pm, { message: 'invalid opt.url: can not create a connection' })
            assert.deepEqual(logs, [])
        })

        it('closed while the answer is on its way: nothing is warned', async function() {
            let logs = []
            let closed = 0
            await failTimes(async () => {
                await tick() //adapter於建構當下即被呼叫, 讓出後才取得使用端
                made[0].close()
                closed++
                return refuse()
            }, { debug: true, funLog: (...args) => logs.push(args) }, 1)
            assert.deepEqual([closed, logs], [1, []])
        })

    })

    describe('every failure is retried, no connection is given up, and the promise stays pending', function() {

        let rows = [
            ['no connection', () => {
                throw httpErr()
            }],
            ['HTTP 401', refuse],
            ['HTTP 500', () => {
                throw httpErr(500, { output: { err: 'x' }, reject: true })
            }],
            ['HTTP 404 without a body', () => {
                throw httpErr(404, '')
            }],
            ['an answer that is not a list', () => ({ output: 1 })],
            ['an answer that is not JSON', () => '<html></html>'],
        ]
        for (let [name, handler] of rows) {
            it(`${name}: 5 attempts`, async function() {
                await failTimes(handler, {}, 5)
            })
        }

        it('[real HTTP] a refused token: it connects once the token is accepted', async function() {
            axios.defaults.adapter = 'http'
            let ok = false
            let asked = 0
            let opt = {
                authenticate: () => {
                    asked += 1
                    return ok
                },
                funcs: { f: () => 1 },
            }
            await withBoot('external', opt, async function(url) {
                let pm = new WComorHapiClient({ url, token: 'tk' })
                made.push(pm)
                await until(() => asked === 1)
                ok = true
                let wo = null
                pm.then((v) => {
                    wo = v
                })
                await until(() => {
                    mock.timers.tick(1000)
                    return wo !== null
                })
                assert.equal(await wo.f(), 1)
            })
        })

    })

})
