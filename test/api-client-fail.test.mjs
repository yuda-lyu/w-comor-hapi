import assert from 'node:assert/strict'
import http from 'node:http'
import axios from 'axios'
import WComorHapiClient from '../src/WComorHapiClient.mjs'
import { DISCONNECTED, remoteErr, errOf, settled, until } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'
import { leaks } from './tools/leak.mjs'


//spec(README〈Client errors〉, sgud/rule/rulebook_client.md R36):
//  a call or a function list that gets no whole answer (no answer in time, the connection is closed before or during the answer, refused) fails with the code W_COMOR_DISCONNECTED and a fixed message, whatever axios reports
//  any answer that is not a success fails with the code W_COMOR_REMOTE_ERROR: the message is its output.err, or 'unknown error' when it is not an answer of this package, whose body is not handed over
//  what the caller gets never holds the token
useNetGuard()


let SEC = 'SECRETfake0123456789abcdefXYZ'
let JSON_TYPE = { 'content-type': 'application/json' }


//rows, 各種失敗: [案名, 處理函數, 呼叫與取名單之失敗值, 是否須等至逾時]
let rows = [
    ['no answer', () => {}, DISCONNECTED, true],
    ['headers, then the body stops', (req, res) => {
        res.writeHead(200, JSON_TYPE)
        res.write('{"out')
    }, DISCONNECTED, true],
    ['headers with a length, then the body stops', (req, res) => {
        res.writeHead(200, { ...JSON_TYPE, 'content-length': 100 })
        res.write('{"out')
    }, DISCONNECTED, true],
    ['the connection is closed during the body', (req, res) => {
        res.writeHead(200, { ...JSON_TYPE, 'content-length': 100 })
        res.write('{"out', () => res.destroy())
    }, DISCONNECTED, false],
    ['the connection is closed before the answer', (req) => req.socket.destroy(), DISCONNECTED, false],
    ['a web page', (req, res) => {
        res.writeHead(200, { 'content-type': 'text/html' })
        res.end('<html>')
    }, remoteErr(), false],
    ['401 with a text', (req, res) => {
        res.writeHead(401)
        res.end('no')
    }, remoteErr(), false],
    ['500 with an output', (req, res) => {
        res.writeHead(500, JSON_TYPE)
        res.end('{"output":{"err":"x","name":"TypeError","code":"E1"},"reject":true}')
    }, remoteErr('x', { remoteName: 'TypeError', remoteCode: 'E1' }), false],
]


describe('api-client-fail', function() {

    let timeout0
    let ends = []
    beforeEach(function() {
        timeout0 = axios.defaults.timeout
    })
    afterEach(async function() {
        axios.defaults.timeout = timeout0
        for (let fn of ends.splice(0).reverse()) {
            await fn()
        }
    })

    //serve, 起HTTP伺服器: 名單只有f, 呼叫f者交handler; bad為true時取名單者亦交handler
    async function serve(handler, bad = false) {
        let s = http.createServer(function(req, res) {
            let text = ''
            req.on('data', (b) => {
                text += b
            })
            req.on('end', function() {
                if (JSON.parse(text).func === 'getFuncs' && !bad) {
                    res.writeHead(200, JSON_TYPE)
                    res.end('{"output":{"sys":"sys","funcs":["f"]}}')
                    return
                }
                handler(req, res)
            })
        })
        await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve))
        ends.push(async function() {
            s.closeAllConnections()
            await new Promise((resolve) => s.close(resolve))
        })
        return `http://127.0.0.1:${s.address().port}/api`
    }

    for (let [name, handler, want, late] of rows) {

        it(`a call: ${name}`, async function() {
            let url = await serve(handler)
            let pm = new WComorHapiClient({ url, token: SEC })
            ends.push(() => pm.close())
            let wo = await pm
            axios.defaults.timeout = 300 //頁面自設之逾時
            let t = performance.now()
            let r = await settled(wo.f(SEC), 5000)
            assert.ok(r.e instanceof Error)
            assert.deepEqual(errOf(r.e), want)
            assert.equal(performance.now() - t >= 290, late)
            assert.deepEqual(leaks(r.e, SEC), [])
        })

        it(`the function list: ${name}`, async function() {
            let url = await serve(handler, true)
            let errs = []
            axios.defaults.timeout = 300
            let pm = new WComorHapiClient({ url, token: SEC, error: (err) => errs.push(err) })
            ends.push(() => pm.close())
            await until(() => errs.length > 0, 'opt.error', 5000)
            assert.ok(errs[0] instanceof Error)
            assert.deepEqual(errs.map(errOf), [want])
            assert.deepEqual(leaks(errs, SEC), [])
        })

    }

    it('the connection is refused', async function() {
        let errs = []
        let pm = new WComorHapiClient({ url: `http://127.0.0.1:1/api?key=${SEC}`, token: SEC, error: (err) => errs.push(err) })
        ends.push(() => pm.close())
        await until(() => errs.length > 0, 'opt.error', 5000)
        assert.deepEqual(errs.map(errOf), [DISCONNECTED])
        assert.deepEqual(leaks(errs, SEC), [])
    })

    it('leaks finds a secret held as text, as bytes, by a key, in a Map, behind a getter or in a non-enumerable property', function() {
        let of = (v) => leaks(v, SEC).map((s) => s.split(' ')[0])
        assert.deepEqual(of(new Error('x')), [])
        assert.deepEqual(of({ a: [{ b: `x${SEC}` }] }), ['inspect', 'json', 'walk'])
        assert.deepEqual(of({ a: Buffer.from(SEC) }), ['walk'])
        assert.deepEqual(of({ [SEC]: 1 }), ['inspect', 'json', 'walk'])
        assert.deepEqual(of({ a: new Map([[1, { b: SEC }]]) }), ['inspect', 'walk'])
        assert.deepEqual(of(Object.defineProperty({}, 'a', { get: () => SEC })), ['walk'])
        assert.deepEqual(of(Object.defineProperty(new Error('x'), 'a', { value: SEC })), ['walk'])
    })

})
