import axios from 'axios'
import get from 'lodash-es/get.js'
import set from 'lodash-es/set.js'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
//import clearXSS from 'wsemi/src/clearXSS.mjs'
import genID from 'wsemi/src/genID.mjs'


//isEncodable, 須為可經encodeURIComponent編碼之非空字串(含孤立之代理碼元者無法編碼, 會拋URIError)
function isEncodable(v) {
    if (!isestr(v)) {
        return false
    }
    try {
        encodeURIComponent(v)
        return true
    }
    catch (err) {
        return false
    }
}


/**
 * 建立http API使用者(Node.js與Browser)端物件
 *
 * 讀取opt時不寫回opt，只讀opt之自有屬性，每鍵只讀一次，除token外之鍵給了而無效時視為未給並取預設(opt.debug為true時另輸出警告)。opt.token為安全相關之鍵(識別使用者)，給了而無效即拒(不取預設，不建立連線、不起重連計時器)；opt本身須為一般物件(undefined與null視為未給)，陣列、函數、類別實例等非一般物件亦拒。
 *
 * @param {Object} opt 輸入設定參數物件
 * @param {String} [opt.url='http://localhost:8080/api'] 輸入http API伺服器網址，需為非空字串，預設為'http://localhost:8080/api'
 * @param {String} [opt.token='*'] 輸入使用者認證用token，須為非空且不含孤立代理碼元之字串，未給(undefined、null)取預設'*'；給了而無效時建構所回傳之Promise以Error('invalid opt.token: must be a non-empty well-formed string')reject(固定訊息不含傳入之值)，opt本身非一般物件時以Error('invalid opt: must be a readable object')reject
 * @param {Function} opt.error 輸入監聽error函數
 * @param {Function} opt.reconn 輸入監聽reconn函數
 * @param {Boolean} [opt.debug=false] 輸入是否於選配之鍵給了而無效時輸出警告，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給則用console.warn，預設null
 * @returns {Promise} 回傳Promise，resolve為映射伺服器端可用函數之物件，各函數輸入皆為單一物件，各函數回傳皆為Promise，用resolve與reject處理回傳結果。伺服器端函數拋錯或reject，或其回傳值無法傳輸時，該呼叫以伺服器回傳之output(物件，含err，可能含name與code)reject。opt.token或opt無效時建構所回傳之Promise以Error reject(見上)
 * @example
 *
 * import WComorHapiClient from 'w-comor-hapi/dist/ws-client-node.umd.js'
 *
 * //opt
 * let opt = {
 *     url: 'http://localhost:8080/api',
 *     token: '*',
 *         error: function(err) {
 *             console.log('client: error:', err)
 *         },
 *         reconn: function() {
 *             console.log('client: reconn')
 *         },
 * }
 *
 * //WComorHapiClient
 * new WComorHapiClient(opt)
 *     .then(function(wo) {
 *         console.log('client: funcs: ', wo)
 *
 *         function core(ps) {
 *             wo.group.plus(ps)
 *                 .then(function(r) {
 *                     console.log('client: plus(' + JSON.stringify(ps) + ')=' + r)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: plus: catch: ', err)
 *                 })
 *             wo.group.div(ps)
 *                 .then(function(r) {
 *                     console.log('client: div(' + JSON.stringify(ps) + ')=' + r)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: div: catch: ', err)
 *                 })
 *             wo.add(ps)
 *                 .then(function(r) {
 *                     console.log(`client: add(${JSON.stringify(ps)})=${r}`)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: add: catch: ', err)
 *                  })
 *             wo.minu(ps)
 *                 .then(function(r) {
 *                     console.log(`client: minu(${JSON.stringify(ps)})=${r}`)
 *                 })
 *                 .catch(function(err) {
 *                     console.log('client: minu: catch: ', err)
 *                  })
 *         }
 *
 *         let i = 100
 *         setInterval(function() {
 *             i += 1
 *             core({
 *                 p1: i,
 *                 p2: 10,
 *             })
 *         }, 1000)
 *
 *     })
 *     .catch(function(err) {
 *         console.log('client: catch', err)
 *     })
 *
 */
function WComorHapiClient(opt) {
    let pm = genPm()
    let wo = {} //回傳操作物件
    let clientId = genID() //供伺服器識別真實連線使用者


    //rd, 讀取opt, 不寫回opt
    let rd = getOptReader('w-comor-hapi WComorHapiClient', opt)


    //token, 安全相關(識別使用者)之鍵以rd.strict先讀: 未給(undefined、null)取預設'*', 給了而無效(含opt本身非一般物件)則以rd.strict所拋之錯誤(固定詞彙不含傳入之值)reject建構所回傳之Promise, 並於此結束(不讀其餘之鍵、不建立連線、不起重連計時器)
    let token = '*'
    try {
        token = rd.strict('token', '*', isEncodable, 'a non-empty well-formed string')
    }
    catch (err) {
        pm.reject(err)
        return pm
    }


    //其餘之鍵無效者取預設
    let url = rd('url', 'http://localhost:8080/api', isestr, 'a non-empty string', '\'http://localhost:8080/api\'')
    let fnError = rd('error', null, isfun, 'a function', 'none')
    let fnReconn = rd('reconn', null, isfun, 'a function', 'none')


    function core() {


        //aj
        function aj(data, mode) {
            let pmm = genPm()

            //data to json string
            // if (mode !== 'upload file') {
            //     data = JSON.stringify(data)
            // }

            // //clearXSS
            // data = clearXSS(data)

            //s
            let s = {
                method: 'POST',
                url,
                data,
                // onUploadProgress: function(ev) {
                //     let p = ev.loaded
                //     let r = 0
                //     if (ev.lengthComputable) {
                //         r = (ev.loaded * 100) / ev.total
                //     }
                //     if (isfun(opt.onUploadProgress)) {
                //         opt.onUploadProgress(Math.floor(r), r, p, 'upload')
                //     }
                // },
                // onDownloadProgress: function (ev) {
                //     let p = ev.loaded
                //     let r = 0
                //     if (ispint(opt.downloadFileSize)) {
                //         r = (ev.loaded * 100) / (opt.downloadFileSize * 1024)
                //     }
                //     if (isfun(opt.onDownloadProgress)) {
                //         opt.onDownloadProgress(Math.floor(r), r, p, 'download')
                //     }
                // },
            }

            //add Content-Type
            if (mode === 'upload file') {
                s['headers'] = {
                    'Content-Type': 'multipart/form-data'
                }
            }

            //add responseType
            if (mode === 'download file') {
                s['responseType'] = 'blob'
            }

            //axios
            axios(s)
                .then(function(res) {
                    //console.log('aj then', res, res.data.output)
                    if (get(res, 'data.reject') === true) {
                        //伺服器端函數拋錯或reject, 以該output reject
                        pmm.reject(res.data.output)
                    }
                    else {
                        pmm.resolve(res.data.output)
                    }
                })
                .catch(function(res) {
                    //console.log('aj catch', res)
                    let err = get(res, 'response.data')
                    if (err) {
                        res = err
                    }
                    else {
                        res = 'can not connection'
                    }
                    pmm.reject(res)
                })

            return pmm
        }


        //execFunction
        function execFunction(func, input = null) {

            //data
            let data = {
                clientId,
                token,
                func,
                input,
            }

            //mode
            let mode = ''
            if (get(input, 'mode')) {
                mode = input.mode
            }

            //aj
            return aj(data, mode)
        }


        //getFuncs
        execFunction('getFuncs')
            .then(function (data) {

                //funcs
                let funcs = get(data, 'funcs')

                //get sys funcs, 須為陣列(允許空陣列)
                if (get(data, 'sys') === 'sys' && isarr(funcs)) {

                    //clear wo
                    wo = {}

                    //bind funcs
                    for (let i = 0; i < funcs.length; i++) {

                        //func
                        let func = funcs[i]

                        //add func
                        let f = function(input) {
                            return execFunction(func, input)
                        }
                        set(wo, func, f)

                    }

                    //resolve
                    pm.resolve(wo)

                }
                else {
                    let err = 'no funcs'
                    if (isfun(fnError)) {
                        fnError(err)
                    }
                    reconn()
                    //pm.reject(err) //不能reject否則無法reconn
                }

            })
            .catch(function(err) {
                if (isfun(fnError)) {
                    fnError(err)
                }
                reconn()
                //pm.reject(err) //不能reject否則無法reconn
            })


    }


    function reconn() {
        setTimeout(function() {
            if (isfun(fnReconn)) {
                fnReconn()
            }
            core()
        }, 1000)
    }


    //core
    core()


    return pm
}


export default WComorHapiClient
