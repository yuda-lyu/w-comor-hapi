import axios from 'axios'
import toPath from 'lodash-es/toPath.js'
import WComorHapiClient from '../../src/WComorHapiClient.mjs'
import { settled } from './hapiHelper.mjs'
import { forkResult } from './forkHelper.mjs'


//本檔兼作子行程之進入檔: 綁定函數名單並比對內建物件置於子行程, 使內建物件即使有變亦不影響測試行程


/**
 * 依函數名稱之路徑逐段取值, 只走自有屬性, 走不到者回undefined
 */
function getOwn(o, name) {
    return toPath(name).reduce((v, k) => (v !== undefined && v !== null && Object.hasOwn(v, k) ? v[k] : undefined), o)
}


//snap, 自三個內建原型起可取得之全部物件與函數(含各原型上之函數與其建構函數), 逐一記其自有鍵(含不可列舉者與Symbol)之描述
function snap() {
    let m = new Map()
    let todo = [['Object.prototype', Object.prototype], ['Function.prototype', Function.prototype], ['Array.prototype', Array.prototype]]
    while (todo.length > 0) {
        let [name, o] = todo.shift()
        if (m.has(o)) {
            continue
        }
        let ds = new Map(Reflect.ownKeys(o).map((k) => [k, Object.getOwnPropertyDescriptor(o, k)]))
        m.set(o, { name, ds })
        for (let [k, d] of ds) {
            for (let v of [d.value, d.get, d.set]) {
                if (v !== null && (typeof v === 'object' || typeof v === 'function')) {
                    todo.push([`${name}.${String(k)}`, v])
                }
            }
        }
    }
    return m
}


//restore, 比對快照後之改動並還原, 回傳有改動之位置
function restore(m) {
    let rs = []
    for (let [o, { name, ds }] of m) {
        for (let k of Reflect.ownKeys(o)) {
            if (!ds.has(k)) {
                rs.push(`${name}.${String(k)} added`)
                Reflect.deleteProperty(o, k)
            }
        }
        for (let [k, d] of ds) {
            let n = Object.getOwnPropertyDescriptor(o, k)
            if (n === undefined || Object.keys(d).some((p) => !Object.is(d[p], n[p]))) {
                rs.push(`${name}.${String(k)} changed`)
                Object.defineProperty(o, k, d)
            }
        }
    }
    return rs
}


//probe, 以刻意之改動驗證比對本身: 內建函數上不可列舉之鍵、Symbol鍵、換掉內建函數, 皆須看得到且可還原
function probe() {
    let m = snap()
    Object.defineProperty(Array.prototype.push, 'k1', { value: 1, configurable: true })
    Object.prototype.toString[Symbol('k2')] = 1
    let fp = Function.prototype
    fp.bind = fp.apply
    return { seen: restore(m), left: restore(m) }
}


//bindAll, 子行程: 逐一以名單建立使用端, 回報各名單之建構結果、各名稱被呼叫時實際執行之函數(null為不提供), 與內建物件之改動
async function bindAll(lists) {
    let rows = []
    for (let names of lists) {
        axios.defaults.adapter = async function(config) {
            let { func } = JSON.parse(config.data)
            let output = func === 'getFuncs' ? { sys: 'sys', funcs: names } : func
            return { data: { output }, status: 200, statusText: 'OK', headers: {}, config, request: {} }
        }
        let m = snap()
        let pm = new WComorHapiClient({ url: 'http://127.0.0.1:9/api', token: 'tk' })
        let r = await settled(pm)
        let changed = restore(m)
        let runs = []
        for (let name of names) {
            let f = r.ok ? getOwn(r.v, name) : null
            runs.push(typeof f === 'function' ? await f(1) : null)
        }
        await pm.close()
        rows.push({ names, ok: r.ok === true, runs, changed })
    }
    return { probe: probe(), rows }
}


/**
 * 於子行程以各名單建立使用端並比對內建物件
 *
 * @param {Array<Array<String>>} lists 輸入各函數名單
 * @returns {Promise<{probe: Object, rows: Array<{names: Array, ok: Boolean, runs: Array, changed: Array<String>}>}>} 子行程未回報即結束者拋錯
 */
function bindInChild(lists) {
    return forkResult(import.meta.url, ['bindAll', JSON.stringify(lists)])
}


if (process.argv[2] === 'bindAll') {
    bindAll(JSON.parse(process.argv[3])).then((r) => process.send(r))
}


export { getOwn, bindInChild }
