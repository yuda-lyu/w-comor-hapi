import assert from 'node:assert/strict'
import { runInChild } from './tools/callbackHelper.mjs'
import { remoteErr } from './tools/hapiHelper.mjs'


//spec(src/WComorHapiClient.mjs之JSDoc opt.error、opt.reconn與close; sgud/rule/rulebook_client.md R28):
//  opt.error、opt.reconn拋錯者, 例外照樣浮現(下一輪事件迴圈原樣拋出, 為同一個物件), 不打斷本套件之重試、取得名單與各呼叫之落定
//  於回呼內呼叫close()者(含其後拋錯者), 不再有任何回呼, 不再重試
//各案於同一個子行程內同時進行(test/tools/callbackHelper.mjs): 取名單第1次為驗證不通過, 第2次為回覆之形狀不符, 第3次成功


const DENIED = ['error', remoteErr('can not authenticate token')]
const NOLIST = ['error', remoteErr()]


//各回呼, 與該回呼拋錯、關閉時依序收到之回呼; 前者之末尾為連上
const SITES = [
    { site: 'error', throwing: [DENIED, ['reconn'], NOLIST, ['reconn']], closing: [DENIED] },
    { site: 'reconn', throwing: [DENIED, ['reconn'], NOLIST, ['reconn']], closing: [DENIED, ['reconn']] },
]


describe('api-callback: 使用端之回呼拋錯, 與於回呼內關閉', function() {

    let got = null
    let list = SITES.flatMap(({ site }) => [['throw'], ['close'], ['close', 'throw']].map((does) => ({ at: site, does })))

    before(async function() {
        got = await runInChild(list)
    })

    //rowOf, 該情形之結果
    function rowOf(site, does) {
        return got.rows[list.findIndex((v) => v.at === site && v.does.join() === does)]
    }

    for (let { site, throwing, closing } of SITES) {

        it(`回呼拋錯(${site}): 仍重連並可呼叫, 例外浮現且為同一個物件`, function() {
            assert.deepEqual(rowOf(site, 'throw'), {
                events: throwing,
                gets: 3,
                connected: true,
                sum: 3,
                surfaced: [1, 2].map((nth) => ({ origin: 'uncaughtException', nth })), //第nth次所拋之物件
            })
        })

        it(`回呼內關閉(${site}): 其後不再有任何回呼與重連; 關閉後拋錯者亦同, 且例外浮現`, function() {
            let row = { events: closing, gets: 1, connected: false, sum: null, surfaced: [] }
            assert.deepEqual(rowOf(site, 'close'), row)
            assert.deepEqual(rowOf(site, 'close,throw'), { ...row, surfaced: [{ origin: 'uncaughtException', nth: 1 }] })
        })

    }

    it('除各回呼所拋出者外, 沒有其他未處理之例外', function() {
        assert.equal(got.others, 0)
    })

})
