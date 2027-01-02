import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import WComorHapiServer from '../src/WComorHapiServer.mjs'
import { until, withBoot, post, bearer, openReq, collectUnhandled } from './tools/hapiHelper.mjs'
import { useNetGuard } from './tools/netGuard.mjs'


//spec(README〈onClientChange〉, sgud/rule/rulebook_server.md R35):
//  clients: one entry per running request; requests with the same clientId are merged, a request without a clientId counts as its own entry (told apart by connId)
//  a client that leaves (its connection is closed) is removed and reported at once, its function still runs to the end; one that leaves before its function starts is not listed
useNetGuard()


//withGate, 函數hold執行至由open()放行為止, 執行fn({ u, h, sizes, seen, st }): seen為每次onClientChange所收之clients, st記錄hold之開始與完成次數
async function withGate(mode, opt, fn) {
    let seen = []
    let st = { begun: 0, ended: 0 }
    let open = null
    let gate = new Promise(function(resolve) {
        open = resolve
    })
    let { unhandled } = await collectUnhandled(async function() {
        await withBoot(mode, {
            authenticate: () => true,
            onClientChange: (clients) => {
                seen.push(clients)
            },
            funcs: {
                hold: async function() {
                    st.begun++
                    await gate
                    st.ended++
                    return 'done'
                },
            },
            ...opt,
        }, async function(u) {
            try {
                await fn({ u, seen, st, open, sizes: () => seen.map((v) => v.length) })
            }
            finally {
                open()
            }
        })
    })
    assert.deepEqual(unhandled, [])
}


describe('api-clients: the response as the handler sees it', function() {

    //callApi, 直接呼叫api路由之處理函數, res為底層之回應物件, during於函數執行中呼叫; 回傳各次通知之筆數與函數執行次數
    async function callApi(res, during = () => {}) {
        let api = null
        let sizes = []
        let runs = 0
        await new WComorHapiServer({
            serverHapi: { //只有route、ext函數之伺服器物件
                route: (r) => {
                    api = r
                },
                ext: () => {},
            },
            authenticate: () => true,
            funcs: {
                f: () => {
                    runs++
                    during()
                    return 1
                },
            },
            onClientChange: (clients) => sizes.push(clients.length),
        })
        let out = { type: () => out, code: () => out, header: () => out, takeover: () => out }
        let h = { response: () => out, continue: 'continue' }
        let req = { headers: {}, info: {}, raw: { req: { pipe: () => {} }, res }, payload: Buffer.from('{"func":"f"}'), route: { settings: { payload: { maxBytes: 1024, timeout: 1000 } } } }
        assert.equal(await api.options.ext.onPreAuth.at(-1).method(req, h), 'continue') //驗證通過者才交處理函數
        await api.handler(req, h)
        return { sizes, runs }
    }

    it('a response that is already closed: the request is not listed, as its close event is over', async function() {
        assert.deepEqual(await callApi({ destroyed: true, once: () => assert.fail('no listener') }), { sizes: [], runs: 1 })
    })

    it('closed while the function runs: removed once, not again when the function ends', async function() {
        let res = Object.assign(new EventEmitter(), { destroyed: false })
        assert.deepEqual(await callApi(res, () => {
            res.emit('close')
            res.emit('close')
        }), { sizes: [1, 0], runs: 1 })
    })

})


for (let mode of ['external', 'standalone']) {
    describe(`api-clients [${mode}]`, function() {

        it('concurrent requests without a clientId (missing, empty, not a string) each count as one entry', async function() {
            await withGate(mode, {}, async function({ u, seen, st, open, sizes }) {
                let pms = []
                for (let extra of [{}, {}, { clientId: '' }, { clientId: 5 }, { clientId: null }]) {
                    pms.push(post(u, { token: 'tk', func: 'hold', ...extra }))
                    await until(() => st.begun === pms.length, 'the call begins')
                }
                assert.deepEqual(sizes(), [1, 2, 3, 4, 5])
                assert.deepEqual(seen[4].map((c) => c.clientId), ['', '', '', '', ''])
                assert.equal(new Set(seen[4].map((c) => c.connId)).size, 5)
                open()
                assert.deepEqual((await Promise.all(pms)).map((r) => r.body), Array(5).fill({ output: 'done' }))
                assert.deepEqual(sizes(), [1, 2, 3, 4, 5, 4, 3, 2, 1, 0])
            })
        })

        it('concurrent requests with the same clientId stay one entry, next to those of other clients', async function() {
            await withGate(mode, {}, async function({ u, seen, st, open, sizes }) {
                let pms = []
                for (let clientId of ['a', 'a', 'b', undefined, 'a']) {
                    pms.push(post(u, { token: 'tk', func: 'hold', clientId }))
                    await until(() => st.begun === pms.length, 'the call begins')
                }
                assert.deepEqual(sizes(), [1, 2, 3]) //同clientId者不另列, 亦不重複通知
                assert.deepEqual(seen[2].map((c) => c.clientId), ['a', 'b', ''])
                open()
                await Promise.all(pms)
                assert.equal(seen.at(-1).length, 0)
            })
        })

        it('a client that leaves is removed and reported at once; its function still runs to the end, once', async function() {
            await withGate(mode, {}, async function({ u, seen, st, open, sizes }) {
                let stay = post(u, { token: 'tk', func: 'hold', clientId: 'stay' })
                await until(() => st.begun === 1, 'the first call begins')
                let gone = openReq(u, { headers: bearer('tk') })
                gone.req.end(JSON.stringify({ func: 'hold', clientId: 'gone' }))
                await until(() => st.begun === 2, 'the second call begins')
                gone.req.destroy()
                await until(() => seen.length === 3, 'the leave is reported')
                assert.deepEqual(seen.map((v) => v.map((c) => c.clientId)), [['stay'], ['stay', 'gone'], ['stay']])
                assert.equal(st.ended, 0) //通知於函數完成之前
                open()
                assert.deepEqual((await stay).body, { output: 'done' })
                await until(() => st.ended === 2, 'both functions end')
                await until(() => seen.length === 4, 'the last change')
                assert.deepEqual(sizes(), [1, 2, 1, 0])
            })
        })

        it('a client that leaves while its token is being checked is never listed and its function does not run; what follows is unaffected', async function() {
            let checked = 0
            let pass = null
            let wait = new Promise(function(resolve) {
                pass = resolve
            })
            await withGate(mode, {
                authenticate: async function(token) {
                    checked++
                    if (token === 'slow') {
                        await wait
                    }
                    return true
                },
            }, async function({ u, seen, st, open, sizes }) {
                open()
                let gone = openReq(u, { headers: bearer('slow') })
                gone.req.end(JSON.stringify({ func: 'hold', clientId: 'gone' }))
                await until(() => checked === 1, 'the check begins')
                gone.req.destroy()
                await gone.closed

                //其後之請求已完成, 伺服器端已得知前者之離開
                assert.deepEqual((await post(u, { token: 'tk', func: 'hold', clientId: 'next' })).body, { output: 'done' })
                pass()
                assert.deepEqual((await post(u, { token: 'tk', func: 'hold', clientId: 'last' })).body, { output: 'done' })
                assert.deepEqual(sizes(), [1, 0, 1, 0])
                assert.equal(st.ended, 2) //只有next與last
                assert.equal(seen.flat().some((c) => c.clientId === 'gone'), false)
            })
        })

    })
}
