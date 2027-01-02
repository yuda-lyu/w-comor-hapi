import assert from 'node:assert/strict'
import fs from 'node:fs'
import net from 'node:net'
import zlib from 'node:zlib'
import { once } from 'node:events'
import { PassThrough, Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import { DENY, tick, settled, withBoot, send, bearer, post, collectUnhandled, fakeHapiServer } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//本檔驗兩事: 應用端交出之串流開啟或關閉失敗時, 服務照常; 請求本體之後還有不合語法之內容者, 回400而服務照常
//皆為真實HTTP請求(127.0.0.1, port 0); 未捕捉之例外由mocha判該案失敗, 未處理之拒絕由collectUnhandled收集
//規則帳本: sgud/rule/rulebook.md
useNetGuard()


let MISSING = fileURLToPath(new URL('./no-such-file.txt', import.meta.url))
let BAD = '{"output":{"err":"bad request"},"reject":true}'
let INVALID = '{"output":{"err":"invalid request: must be a JSON object"},"reject":true}'


//sleep
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms))
}


//alive, 服務照常: 其後之呼叫得到結果
async function alive(url) {
    let r = await post(url, { token: 'tk', clientId: 'c', func: 'f' })
    assert.deepEqual([r.status, r.text], [200, '{"output":"ok"}'])
}


//base, 各案共用之選項
function base(routes) {
    return { authenticate: (token) => token === 'tk', funcs: { f: () => 'ok' }, routes }
}


//failing, 開啟或關閉失敗之串流: 皆由應用端之處理函數建立並交出
let failing = [
    () => fs.createReadStream(MISSING),
    () => new Readable({
        construct: (cb) => setTimeout(() => cb(new Error('open')), 30),
        read() {},
    }),
    async () => {
        let fail = null
        let s = new Readable({
            construct: (cb) => {
                fail = cb
            },
            read() {},
        })
        await tick()
        setImmediate(() => fail(new Error('open')))
        return s
    },
    () => {
        let s = new Readable({ read() {} })
        process.nextTick(() => s.destroy(new Error('open')))
        return s
    },
    () => {
        let out = new PassThrough()
        let src = fs.createReadStream(MISSING)
        src.on('error', (err) => out.emit('error', err))
        src.pipe(out)
        return out
    },
    () => {
        let out = new PassThrough()
        process.nextTick(() => out.emit('error', new Error('source')))
        return out
    },
    () => {
        let s = new PassThrough()
        s.write('part')
        setTimeout(() => s.destroy(new Error('source')), 30)
        return s
    },
    () => {
        let s = new Readable({
            read() {},
            destroy: (reason, cb) => setTimeout(() => cb(new Error('close')), 5),
        })
        s.push('part')
        setTimeout(() => s.push(null), 10)
        return s
    },
]


describe('WComorHapiServer(standalone) a stream given by a route of the application', function() {

    for (let [i, make] of failing.entries()) {

        it(`a stream that can not be opened or closed (${i + 1}): the request ends and the service goes on, for {GET, HEAD, POST} x {plain, gzip} x {the stream, a response made from it}`, async function() {
            let made = []
            let mk = async () => {
                let s = await make()
                made.push(s)
                return s
            }
            let routes = [
                { method: ['GET', 'POST'], path: '/s', gate: 'public', handler: () => mk() },
                { method: ['GET', 'POST'], path: '/r', gate: 'login', handler: async (req, h) => h.response(await mk()).type('text/plain') },
            ]
            await withBoot('standalone', base(routes), async function(url) {
                let { unhandled } = await collectUnhandled(async function() {
                    for (let method of ['GET', 'HEAD', 'POST']) {
                        for (let path of ['s', 'r']) {
                            for (let enc of ['identity', 'gzip']) {
                                let at = `${method} ${path} ${enc}`
                                let r = await settled(send(url.replace(/api$/, path), { method, headers: { 'accept-encoding': enc, ...bearer('tk') } }), 3000)
                                assert.equal(r.hang, undefined, at)
                                await alive(url)
                            }
                        }
                    }
                    await sleep(60) //使上列各串流之失敗皆已發生
                    assert.equal(made.length, 12)
                    assert.deepEqual(made.filter((s) => !s.errored && !s.destroyed && !(s instanceof PassThrough)), [])
                    await alive(url)
                })
                assert.deepEqual(unhandled, [])
            })
        })

    }

    it('a stream that can not be opened or closed, for a route with its own onPreResponse: the request ends and the service goes on', async function() {
        let make = null
        let ext = {
            onPreResponse: {
                method: async (req, h) => {
                    await sleep(60)
                    return h.continue
                },
            },
        }
        let routes = [
            { method: 'GET', path: '/s', gate: 'public', options: { ext }, handler: () => make() },
            { method: 'GET', path: '/r', gate: 'public', options: { ext }, handler: async (req, h) => h.response(await make()).type('text/plain') },
        ]
        await withBoot('standalone', base(routes), async function(url) {
            let { unhandled } = await collectUnhandled(async function() {
                for (let i = 0; i < failing.length; i++) {
                    make = failing[i]
                    for (let path of ['s', 'r']) {
                        for (let method of ['GET', 'HEAD']) {
                            let r = await settled(send(url.replace(/api$/, path), { method }), 3000)
                            assert.equal(r.hang, undefined, `${i + 1} ${path} ${method}`)
                            await alive(url)
                        }
                    }
                }
            })
            assert.deepEqual(unhandled, [])
        })
    })

    it('a stream that can not be opened or closed, for clients that do not wait: the service goes on', async function() {
        let given = null
        let make = null
        let gate = null
        let routes = [{
            method: 'GET',
            path: '/s',
            gate: 'public',
            handler: async () => {
                given.resolve()
                await gate
                return make()
            },
        }]
        await withBoot('standalone', base(routes), async function(url) {
            let { unhandled } = await collectUnhandled(async function() {
                for (make of failing) {
                    for (let when of ['before', 'while']) {
                        given = Promise.withResolvers()
                        let hold = Promise.withResolvers()
                        gate = hold.promise
                        let s = net.connect(new URL(url).port, '127.0.0.1')
                        s.on('error', () => {})
                        s.write('GET /s HTTP/1.1\r\nHost: a\r\n\r\n')
                        await given.promise
                        if (when === 'before') {
                            s.destroy()
                            await sleep(10)
                            hold.resolve()
                        }
                        else {
                            hold.resolve()
                            await sleep(10)
                            s.destroy()
                        }
                        await sleep(50)
                        await alive(url)
                    }
                }
            })
            assert.deepEqual(unhandled, [])
        })
    })

    it('a stream that does not fail is sent whole, also as the source of a response, also compressed; other results are unchanged', async function() {
        let text = 'abc'.repeat(5000)
        let results = {
            stream: () => Readable.from([Buffer.from(text)], { objectMode: false }),
            later: async () => {
                let s = new PassThrough()
                setTimeout(() => s.end(text), 20)
                return s
            },
            text: () => text,
            object: () => ({ pipe: 1, on: 2 }),
            onOnly: () => ({ on: () => {}, v: 1 }),
            zero: () => 0,
            none: () => null,
        }
        let kind = ''
        let routes = [
            { method: 'GET', path: '/s', gate: 'public', handler: () => results[kind]() },
            { method: 'GET', path: '/r', gate: 'public', handler: async (req, h) => h.response(await results[kind]()).type('text/plain') },
        ]
        await withBoot('standalone', base(routes), async function(url) {
            for (let [k, want] of [['stream', text], ['later', text], ['text', text], ['object', '{"pipe":1,"on":2}'], ['onOnly', '{"v":1}'], ['zero', '0'], ['none', '']]) {
                kind = k
                for (let path of want.startsWith('{') ? ['s'] : ['s', 'r']) {
                    for (let enc of ['identity', 'gzip']) {
                        let r = await send(url.replace(/api$/, path), { method: 'GET', headers: { 'accept-encoding': enc } })
                        assert.deepEqual([r.status, r.text], [want === '' ? 204 : 200, want], `${k} ${path} ${enc}`)
                    }
                }
            }
        })
    })

    it('every way to write the handler of a route is covered; its arguments and this are kept, and the given objects are not changed', async function() {
        let make = null
        let seen = []
        let handler = function(req, h) {
            seen.push([this === null || this === undefined ? null : this.v, req.path, typeof h.response])
            return make()
        }
        let routes = [
            { method: 'GET', path: '/1', gate: 'public', handler },
            { method: 'GET', path: '/2', gate: 'public', options: { handler } },
            { method: 'GET', path: '/3', gate: 'public', options: () => ({ handler }) },
            { method: 'GET', path: '/4', gate: 'public', config: { handler } },
            { method: 'GET', path: '/5', gate: 'public', config: () => ({ handler }) },
            { method: 'GET', path: '/6', gate: 'public', options: { bind: { v: 'mine' } }, handler },
            { method: 'GET', path: '/7', gate: 'login', options: { bind: { v: 'mine' } }, handler },
            { method: 'GET', path: '/8', gate: 'login', options: { handler } },
        ]
        let snap = () => routes.map((r) => [Object.entries(r), Object.entries(r.options || r.config || {})])
        let before = snap()
        await withBoot('standalone', base(routes), async function(url) {
            for (let [k, want] of [['fails', undefined], ['works', 'abc']]) {
                make = k === 'fails' ? failing[0] : () => 'abc'
                seen.length = 0
                for (let i = 1; i <= routes.length; i++) {
                    let r = await settled(send(url.replace(/api$/, i), { method: want === undefined ? 'HEAD' : 'GET', headers: bearer('tk') }))
                    assert.equal(r.hang, undefined)
                    if (want !== undefined) {
                        assert.deepEqual([r.v.status, r.v.text], [200, want])
                    }
                    await sleep(20)
                    await alive(url)
                }
                assert.deepEqual(seen, routes.map((r, i) => [i === 5 || i === 6 ? 'mine' : null, `/${i + 1}`, 'function']))
            }
        })
        assert.deepEqual(snap(), before)
    })

    it('a handler that is not a function, and options that are not a plain object, reach hapi as they are', async function() {
        let fk = fakeHapiServer()
        class Opt {}
        let file = { file: 'a.txt' }
        let options = new Opt()
        let config = { handler: file, tags: ['t'] }
        try {
            await new WComorHapiServer({
                authenticate: () => true,
                routes: [
                    { method: 'GET', path: '/a', gate: 'public', handler: file },
                    { method: 'GET', path: '/b', gate: 'public', options },
                    { method: 'GET', path: '/c', gate: 'public', config },
                    { method: 'GET', path: '/d', gate: 'public', options: undefined, handler: file },
                    {
                        method: 'GET',
                        path: '/e',
                        gate: 'public',
                        options: function(...args) {
                            return [this, ...args]
                        },
                    },
                ],
            })
        }
        finally {
            fk.restore()
        }
        let got = fk.servers[0].routes.slice(1)
        assert.equal(got[0].handler, file)
        assert.equal(got[1].options, options)
        assert.deepEqual(got[2], { method: 'GET', path: '/c', config })
        assert.equal(got[2].config.handler, file)
        assert.deepEqual(got[3], { method: 'GET', path: '/d', options: undefined, handler: file })
        assert.deepEqual(got[4].options.call('bind', 'server', 2), ['bind', 'server', 2])
    })

    it('a handler that throws or rejects is answered with 500, and the service goes on', async function() {
        let routes = [
            {
                method: 'GET',
                path: '/t',
                gate: 'public',
                handler: () => {
                    throw new Error('SECRET-handler')
                },
            },
            { method: 'GET', path: '/p', gate: 'public', handler: () => Promise.reject(new Error('SECRET-handler')) },
        ]
        await withBoot('standalone', base(routes), async function(url) {
            let { unhandled } = await collectUnhandled(async function() {
                for (let path of ['t', 'p']) {
                    let r = await send(url.replace(/api$/, path), { method: 'GET' })
                    assert.equal(r.status, 500)
                    assert.ok(!r.text.includes('SECRET'))
                    await alive(url)
                }
            })
            assert.deepEqual(unhandled, [])
        })
    })

})


//rawReq, 以一條連線逐字送出parts(各段之間讓出事件迴圈), 至連線結束為止(至多1500ms), 回傳{ statuses, closed }: 各則回覆之狀態碼, 是否由伺服器結束連線
async function rawReq(url, parts) {
    let s = net.connect(new URL(url).port, '127.0.0.1')
    let text = ''
    s.on('error', () => {})
    s.on('data', (b) => {
        text += b.toString('utf8')
    })
    await once(s, 'connect')
    let closed = new Promise((resolve) => s.on('close', resolve)) //連線被重設者亦算結束, 故不用once(其遇error即拒絕)
    for (let part of parts) {
        if (s.writable) {
            s.write(part)
            await sleep(5)
        }
    }
    let ended = await Promise.race([closed.then(() => true), sleep(1500).then(() => false)])
    s.destroy()
    return { statuses: [...text.matchAll(/HTTP\/1\.1 (\d{3})/g)].map((m) => Number(m[1])), closed: ended }
}


describe('WComorHapiServer bodies that can not be read, and content after the body', function() {

    let OK = JSON.stringify({ clientId: 'c', func: 'f' })
    let JSON_TYPE = 'application/json'

    //head, 請求之標頭
    function head(path, token, type, body, conn) {
        return `POST ${path} HTTP/1.1\r\nHost: a\r\n${token === null ? '' : `Authorization: Bearer ${token}\r\n`}Connection: ${conn}\r\nContent-Type: ${type}\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n`
    }

    for (let mode of ['external', 'standalone']) {

        it(`${mode}: content that is not valid after the body is answered with 400 and the service goes on`, async function() {
            let routes = [
                { method: 'POST', path: '/login', gate: 'login', handler: () => ({ ok: 1 }) },
                { method: 'POST', path: '/public', gate: 'public', handler: () => ({ ok: 1 }) },
            ]
            let paths = mode === 'standalone' ? ['/api', '/login', '/public', '/none'] : ['/api', '/none']
            let tails = ['\0\0 not http\r\n\r\n', 'GET / HTTP/1.1\r\nHost: a\r\nA B: 1\r\n\r\n']
            let bodies = [[JSON_TYPE, OK], [JSON_TYPE, 'null'], [JSON_TYPE, '{"a'], [JSON_TYPE, ''], ['application/xml', '<a/>'], ['zz', '{}']]
            await withBoot(mode, base(routes), async function(url) {
                let { unhandled } = await collectUnhandled(async function() {
                    for (let path of paths) {
                        for (let token of ['tk', 'other']) {
                            let isRefused = token === 'other' && (path === '/api' || path === '/login') //驗證不通過者先得401, 其後連線即結束
                            for (let [type, body] of bodies) {
                                for (let conn of ['keep-alive', 'close']) {
                                    for (let tail of tails) {
                                        for (let split of [false, true]) {
                                            let at = `${path} ${token} ${type} ${body} ${conn} ${tail.length} ${split}`
                                            let h = head(path, token, type, body, conn) + body
                                            let r = await rawReq(url, split ? [h, tail] : [h + tail])
                                            let i = `${at} ${JSON.stringify(r)}`
                                            assert.ok(!r.statuses.includes(500), i)
                                            assert.ok(r.closed, i)
                                            if (conn === 'keep-alive' && !isRefused) {
                                                assert.equal(r.statuses.at(-1), 400, i)
                                            }
                                        }
                                    }
                                }
                                await alive(url)
                            }
                        }
                    }
                })
                assert.deepEqual(unhandled, [])
            })
        })

        it(`${mode}: a body that can not be read is answered with 400 and the service goes on`, async function() {
            let gz = zlib.gzipSync(OK)
            await withBoot(mode, base([{ method: 'POST', path: '/public', gate: 'public', handler: () => ({ ok: 1 }) }]), async function(url) {
                let { unhandled } = await collectUnhandled(async function() {
                    for (let [body, enc] of [['{}', 'gzip'], ['zz', 'deflate'], [gz.subarray(0, 12), 'gzip'], ['{"a', undefined]]) {
                        let headers = { 'content-type': 'application/json', ...bearer('tk'), ...(enc ? { 'content-encoding': enc } : {}) }
                        let r = await send(url, { headers, body })
                        assert.deepEqual([r.status, r.text], [400, enc ? BAD : INVALID])
                        if (mode === 'standalone') {
                            assert.equal((await send(url.replace(/api$/, 'public'), { headers, body })).status, 400)
                        }
                        await alive(url)
                    }
                    let s = net.connect(new URL(url).port, '127.0.0.1')
                    s.on('error', () => {})
                    s.write(`POST /api HTTP/1.1\r\nHost: a\r\nAuthorization: Bearer tk\r\nContent-Type: application/json\r\nContent-Encoding: gzip\r\nContent-Length: ${gz.length}\r\n\r\n`)
                    s.write(gz.subarray(0, 15))
                    await sleep(20)
                    s.destroy()
                    await sleep(30)
                    await alive(url)
                })
                assert.deepEqual(unhandled, [])
            })
        })

    }

    it('the body null is a normal body for every kind of route', async function() {
        let got = []
        let handler = (req) => {
            got.push(req.payload)
            return 'ok'
        }
        let routes = [
            { method: 'POST', path: '/login', gate: 'login', handler },
            { method: 'POST', path: '/public', gate: 'public', handler },
        ]
        await withBoot('standalone', base(routes), async function(url) {
            let headers = { 'content-type': 'application/json', ...bearer('tk') }
            for (let path of ['login', 'public']) {
                let r = await send(url.replace(/api$/, path), { headers, body: 'null' })
                assert.deepEqual([r.status, r.text], [200, 'ok'])
            }
            assert.deepEqual(got, [null, null])
            assert.equal((await send(url, { headers, body: 'null' })).text, INVALID)
            assert.equal((await send(url, { headers: { 'content-type': 'application/json' }, body: 'null' })).text, DENY)
        })
    })

    it('a route that reads its own body as a stream gets it whole', async function() {
        let big = 'x'.repeat(300000)
        let routes = [{
            method: 'POST',
            path: '/up',
            gate: 'login',
            options: { payload: { output: 'stream', parse: false, maxBytes: 1000000 } },
            handler: async (req) => {
                let n = 0
                for await (let b of req.payload) {
                    n += b.length
                }
                return String(n)
            },
        }]
        await withBoot('standalone', base(routes), async function(url) {
            let r = await send(url.replace(/api$/, 'up'), { headers: { 'content-type': 'text/plain', ...bearer('tk') }, body: big })
            assert.deepEqual([r.status, r.text], [200, '300000'])
        })
    })

    it('where the application pipes the body itself: on a route that takes it as a stream the target is left as it is; the options given to pipe are kept', async function() {
        let counts = []
        let take = async (src, opt) => {
            let dest = new PassThrough()
            let n = dest.listenerCount('error')
            src.pipe(dest, opt)
            counts.push(dest.listenerCount('error') - n)
            let text = ''
            dest.on('data', (b) => {
                text += b
            })
            await once(src, 'end')
            await tick()
            return `${text} ${dest.writableEnded}`
        }
        let onPreAuth = { method: async (req, h) => h.response(await take(req.raw.req, { end: false })).takeover() }
        let routes = [
            { method: 'POST', path: '/up', gate: 'public', options: { payload: { output: 'stream', parse: false } }, handler: (req) => take(req.payload) },
            { method: 'POST', path: '/own', gate: 'public', options: { ext: { onPreAuth } }, handler: () => 'not reached' },
        ]
        let direct = new PassThrough()
        let n = direct.listenerCount('error')
        Readable.from([]).pipe(direct)
        n = direct.listenerCount('error') - n
        await withBoot('standalone', base(routes), async function(url) {
            for (let [path, want] of [['up', 'abc true'], ['own', 'abc false']]) {
                let r = await send(url.replace(/api$/, path), { headers: { 'content-type': 'text/plain' }, body: 'abc' })
                assert.deepEqual([r.status, r.text], [200, want], path)
            }
            assert.equal(counts[0], n)
        })
    })

})
