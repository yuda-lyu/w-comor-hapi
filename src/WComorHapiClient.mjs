import axios from 'axios'
import attempt from 'lodash-es/attempt.js'
import get from 'lodash-es/get.js'
import has from 'lodash-es/has.js'
import isEqual from 'lodash-es/isEqual.js'
import isObject from 'lodash-es/isObject.js'
import some from 'lodash-es/some.js'
import sortBy from 'lodash-es/sortBy.js'
import toPath from 'lodash-es/toPath.js'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import genErr from 'wsemi/src/genErr.mjs'
import getGlobal from 'wsemi/src/getGlobal.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import chkOrmStr from 'wsemi/src/chkOrmStr.mjs'
//import clearXSS from 'wsemi/src/clearXSS.mjs'
import genID from 'wsemi/src/genID.mjs'
import genClose from './util/genClose.mjs'
import packField from './util/packField.mjs'


//isEncodable, 須為可經encodeURIComponent編碼之非空字串(含孤立之代理碼元者無法編碼, 會拋URIError)
function isEncodable(v) {
    //chkOrmStr之名稱帶Orm, 實為通用之字串良構檢核; NUL可編碼故不檢
    return isestr(v) && chkOrmStr(v, { nul: false }) === null
}


//ERR_URL, 網址無法使用之固定訊息(不含傳入之值與原生錯誤之文字)
let ERR_URL = 'invalid opt.url: can not create a connection'


//readUrl, 讀取網址, 回傳去頭尾空白者, 相對網址亦可, 不可用者回傳null
function readUrl(v) {
    let s = v.trim()

    //check, 沒有內容
    if (s === '') {
        return null
    }

    //check, 去頭尾空白後任何一處含空白、控制字元或看不見之格式字元(如U+200B、U+00AD)者不收: 網址之解析會默默移除其中之定位、換行與主機內之格式字元, 所連者即為另一個名稱, 故須先判定
    if (/[\s\p{Cc}\p{Cf}]/u.test(s)) {
        return null
    }

    return s
}


//hasUserInfo, 網址是否帶使用者名稱或密碼, 相對網址亦可; 無法剖析者為否, 交首次連線時判定
function hasUserInfo(url) {
    try {
        let u = new URL(url, 'http://localhost')
        return u.username !== '' || u.password !== ''
    }
    catch (err) {
        return false
    }
}


//isUsableUrl, 請求之最終網址(依axios之規則由baseURL與url組成, 瀏覽器內以頁面網址為基底)是否可剖析且協定為http或https
function isUsableUrl(config) {
    try {
        let full = axios.getUri({
            baseURL: config.baseURL || '', //給''則不取axios.defaults.baseURL
            url: config.url,
            allowAbsoluteUrls: config.allowAbsoluteUrls,
            params: null, //查詢參數不影響判定
        })
        let g = getGlobal()
        let base = get(g, 'document.baseURI') || get(g, 'location.href') //前者為瀏覽器解析相對網址之基底, Web Worker只有後者, Node.js皆無
        let { protocol } = new URL(full, base)
        return protocol === 'http:' || protocol === 'https:'
    }
    catch (err) {
        return false
    }
}


//bindFuncs, 由函數名單建立操作物件, genFunc(name)須回傳呼叫該名稱之函數; 結果與名單次序無關, 無法綁定之名稱略過, 不拋錯
//同族套件用同一份, 故只用lodash-es與傳入之genFunc
function bindFuncs(funcs, genFunc) {
    let wo = {}

    //items, 名稱依lodash之路徑規則解讀(a.b與a["b"]為同一處), 其後一律以路徑判斷; 不是字串者不取, 空字串與過長而使toPath拋錯者(attempt回傳Error)沒有任何一段, 於下方不會綁定
    let items = funcs
        .filter((name) => typeof name === 'string')
        .map((name) => ({ name, path: attempt(toPath, name) }))

    //sortBy, 段數少者先, 使上層名稱(如user)先於其下層(如user.group)綁定, 兩者皆可呼叫; 其後依名稱長度與名稱, 使同一處有多種寫法時取用固定者
    items = sortBy(items, ['path.length', 'name.length', 'name'])

    items.forEach(function({ name, path }) {

        //check, 整條路徑只有then或toJSON一段者不綁定, then.x與a.then等多段者不受限: 操作物件由Promise交出, 有名為then之函數者會被當成thenable, 使建構永不落定且該函數被自動呼叫; 有名為toJSON之函數者, 對操作物件執行JSON.stringify即送出一次呼叫
        if (isEqual(path, ['then']) || isEqual(path, ['toJSON'])) {
            return
        }

        //check, 任一段為不可用之名稱(同lodash之set)者整個略過; 須於建立任何一層之前判定, 否則留下空的上層
        if (some(path, (key) => ['__proto__', 'constructor', 'prototype'].includes(key))) {
            return
        }

        //o, 沿路徑逐段往下, 只走自有屬性, 故各段恆為本函數所建立之物件或已綁定之函數
        let o = wo
        for (let i = 0; i < path.length; i++) {
            let key = path[i]

            //check, 上一段為函數本身之屬性(如user.name)則無法再往下; 其時各層皆為原有, 尚未建立任何一層
            if (!isObject(o)) {
                return
            }

            //已有自有屬性者保留, 沒有者於此建立: 最後一段為函數, 其餘為普通物件(下一段為數字者亦同, 不建立陣列); 用defineProperty則同名之繼承屬性為唯讀或存取器時仍可建立
            if (!has(o, [key])) {
                let value = i === path.length - 1 ? genFunc(name) : {}
                Object.defineProperty(o, key, { value, writable: true, enumerable: true, configurable: true })
            }

            o = o[key]
        }

    })

    return wo
}


//callUser, 呼叫使用者之回呼: 拋錯者於下一輪事件迴圈原樣拋出(Node.js預設仍結束行程), 不打斷本套件之重連、取名單與各呼叫之落定
function callUser(fn, ...args) {
    if (!isfun(fn)) {
        return
    }
    try {
        fn(...args)
    }
    catch (err) {
        setTimeout(() => {
            throw err
        }, 0)
    }
}


/**
 * 建立http API使用者(Node.js與Browser)端物件
 *
 * 讀取opt時不寫回opt，只讀opt之自有屬性，每鍵只讀一次，除token與url外之鍵給了而無效時視為未給並取預設(opt.debug為true時另輸出警告)。opt.token(識別使用者)與opt.url(連線目標)給了而無效即拒(不取預設，不建立連線、不起重連計時器)；opt本身須為一般物件(undefined與null視為未給)，陣列、函數、類別實例等非一般物件亦拒。
 *
 * token以標頭Authorization: Bearer <encodeURIComponent(token)>送出，編碼後過長(約16KB，為Node.js之標頭總量上限)者無法送出。輸入以JSON規則傳輸，故Buffer與Uint8Array可放在輸入內，File與Blob不行。
 *
 * 使用全域之axios送出，瀏覽器內自行載入axios者須為1.5.0以上。標頭Authorization與請求本體一律以本套件所給者送出，不受全域axios之請求攔截器與axios.defaults.auth影響；攔截器所加之其他標頭照常送出，加入本體之欄位則會被捨棄；攔截器自行指定config.adapter者照用該adapter，其所收到之標頭與本體亦為本套件所給者。攔截器所見之config.data為JSON字串，不可當成物件改寫。例外：攔截器或axios.defaults.baseURL所給之網址帶使用者名稱或密碼者，axios會改送Basic認證，請勿如此設定。於全域axios設有回應攔截器者，會收到驗證不通過之HTTP 401，攔截器須把原錯誤交回(return Promise.reject(error))，否則呼叫只得'can not connection'。
 *
 * @param {Object} opt 輸入設定參數物件
 * @param {String} [opt.url='http://localhost:8080/api'] 輸入http API伺服器網址，需為非空字串，給了而無效時建構所回傳之Promise以Error('invalid opt.url: must be a non-empty string')reject，帶使用者名稱或密碼者以Error('invalid opt.url: must not contain a username or password')reject；去頭尾空白後沒有內容，或仍含空白、控制字元或格式字元(如零寬空格)者(須以百分比編碼)以Error('invalid opt.url: can not create a connection')reject，不送出請求；網址無法剖析(如Node.js內之相對網址；瀏覽器內以頁面網址為基底故可用)，或協定不是http、https者，於首次連線失敗時以同一錯誤reject並停止，不呼叫opt.error亦不重試(全域axios之請求攔截器先拋錯者不判定網址，照一般之連線失敗重試)，其餘之連線失敗一律呼叫opt.error並重試，預設為'http://localhost:8080/api'
 * @param {String} [opt.token='*'] 輸入使用者認證用token，須為非空且不含孤立代理碼元之字串，未給(undefined、null)取預設'*'；給了而無效時建構所回傳之Promise以Error('invalid opt.token: must be a non-empty well-formed string')reject(固定訊息不含傳入之值)，opt本身非一般物件時以Error('invalid opt: must be a readable object')reject
 * @param {Function} [opt.error] 輸入監聽error函數，於取得函數名單失敗時呼叫，每次嘗試恰一次，其後每1秒自行重試。傳入之值：驗證不通過為{ err: 'can not authenticate token' }，伺服器端opt.filterFuncs失敗為{ err: 'can not filter functions' }，其他HTTP錯誤為伺服器回覆之output(如{ err: 'server is closed' })或回覆本文，連線失敗或HTTP錯誤而沒有本文為'can not connection'，回覆之形狀不符為'no funcs'。連上後各呼叫之失敗不經此函數。失敗之原因只經此函數通知，沒有可用者(未給或非函數)則opt.debug為true時輸出一次固定訊息之警告(每個行程一次，不含原因)，未給opt.error又未開opt.debug者看不出原因。其拋錯不影響重試，該錯誤於下一輪事件迴圈原樣拋出，成為未捕捉之例外：Node.js預設會結束行程，須自行攔下，或以process.on('uncaughtException')處理
 * @param {Function} [opt.reconn] 輸入監聽reconn函數，於每次重試之前呼叫。其拋錯不影響該次重試，處置同opt.error
 * @param {Boolean} [opt.debug=false] 輸入是否輸出警告: 選配之鍵給了而無效，或給了未宣告之鍵(debug、funLog兩鍵本身無效者除外，取預設而不警告)，與沒有可用之opt.error而取得函數名單失敗，每個行程對同一選項各一次，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告輸出函數，格式為(msg, { fn, reason, key })=>{}，未給則用console.warn，預設null
 * @returns {Promise} 回傳Promise，resolve為映射伺服器端可用函數之物件，各函數輸入皆為單一物件，各函數回傳皆為Promise，用resolve與reject處理回傳結果。名稱以路徑解讀(同lodash之路徑規則)，各層皆為一般物件(a.0之a亦同，不是陣列)，a.b與a["b"]等同指一處者只提供其一。一個名稱可為另一名稱之前段(如user與user.group)，兩者皆可呼叫，結果與名單之次序無關；無法綁定之名稱略過，其餘照常可用：下層名稱與函數本身之屬性同名者(如有user時之user.name、user.length)，任一段為__proto__、constructor或prototype者(整個略過，不留下空的上層)，以及路徑只有then或toJSON一段者(物件由Promise交出，有名為then之函數會被當成Promise而永不落定；有名為toJSON之函數者，以JSON.stringify處理該物件即送出一次呼叫；then.x、a.then、a.toJSON不受限)。
 * 呼叫失敗一律reject，其值有四種：字串'can not connection'(連線失敗、HTTP 2xx而本文不是JSON物件，或HTTP錯誤而沒有本文)；伺服器回傳之output物件{ err, name, code }(驗證不通過、找不到函數或該token不可用、伺服器端函數拋錯或reject、回傳值無法傳輸，以及伺服器之其他HTTP錯誤)；HTTP錯誤而本文不是本套件伺服器之格式者為該回覆本文(如反向代理之HTML字串)；帶code之Error('W_COMOR_INVALID_INPUT'為輸入無法傳輸而未送出，訊息為'can not serialize input'：無法序列化(如BigInt、循環參照)，或序列化後消失(函數、Symbol、toJSON回傳undefined者；undefined與未給者以null送出，不在此列)；'W_COMOR_CLOSED'為已close，含input之toJSON或存取器於序列化途中呼叫close者)。伺服器端函數自己回傳{ err }屬正常結果而resolve。
 * 取得函數名單失敗(含連線失敗)時每1秒自行重試，沒有不再重試之情形(opt.url無效者除外，見上)，故所回傳之Promise於取得名單之前不落定。
 * 函數名單以函數名稱getFuncs向伺服器端取得，回覆之output須為{ sys: 'sys', funcs: 陣列 }(自寫伺服器端者亦須如此)，陣列內不是非空字串者略過。
 * 所回傳之Promise另帶close函數，呼叫後停止重試、中止進行中之請求，其後不再呼叫opt.error與opt.reconn，尚未落定之建構Promise維持不落定；重複呼叫(含於回呼內與關閉途中呼叫者)回同一個Promise。then()回傳之新Promise不帶close，須保留原Promise。opt、opt.token或opt.url無效時建構所回傳之Promise以Error reject(見上)
 * @example
 *
 * import WComorHapiClient from 'w-comor-hapi/dist/w-comor-hapi-client.umd.js'
 *
 * //opt
 * let opt = {
 *     url: 'http://localhost:8080/api',
 *     token: 'token-of-user',
 *     error: function(err) {
 *         console.log('client: error:', err)
 *     },
 *     reconn: function() {
 *         console.log('client: reconn')
 *     },
 * }
 *
 * //WComorHapiClient, 保留所回傳之Promise則可呼叫client.close()關閉使用者端
 * let client = new WComorHapiClient(opt)
 * client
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
    let clientId = genID() //供伺服器識別真實連線使用者
    let closed = false //是否已呼叫close
    let timer = null //重連之計時器
    let pendings = new Set() //已送出而等待回覆之請求, 元素為{ reject, ac }


    //close, 關閉使用者端: 停止重連計時器, 使等待回覆之呼叫失敗並中止其請求, 之後不再連線與重連; 重複呼叫回同一個Promise
    //掛於建構所回傳之Promise, 須先於任何提早返回(opt無效而已reject者亦可呼叫)
    pm.close = genClose(async function() {
        closed = true
        clearTimeout(timer)
        pendings.forEach(function(pending) {
            pending.reject(genErr('W_COMOR_CLOSED', 'client is closed before getting the reply'))
            pending.ac.abort()
        })
    })


    //notify, 通知使用者之回呼, 已關閉者不通知; 每一處通知皆經此, 不逐處各判以免漏判
    function notify(fn, ...args) {
        if (!closed) {
            callUser(fn, ...args)
        }
    }


    //rd, 讀取opt, 不寫回opt
    let rd = getOptReader('w-comor-hapi WComorHapiClient', opt, {
        known: ['url', 'token', 'error', 'reconn', 'debug', 'funLog'],
    })


    //token(識別使用者)與url(連線目標), 為安全相關之鍵故以rd.strict先讀: 未給(undefined、null)取預設, 給了而無效(含opt本身非一般物件)則以固定詞彙(不含傳入之值)之錯誤reject建構所回傳之Promise, 並於此結束(不讀其餘之鍵、不建立連線、不起重連計時器)
    let token = ''
    let url = ''
    try {
        token = rd.strict('token', '*', isEncodable, 'a non-empty well-formed string')
        url = readUrl(rd.strict('url', 'http://localhost:8080/api', isestr, 'a non-empty string'))
        if (url === null) {
            throw new Error(ERR_URL)
        }

        //check, 帶使用者名稱或密碼者axios會改送Basic認證而刪去token, 故即拒
        if (hasUserInfo(url)) {
            throw new Error('invalid opt.url: must not contain a username or password')
        }
    }
    catch (err) {
        pm.reject(err)
        return pm
    }


    //其餘之鍵無效者取預設
    let fError = rd('error', null, isfun, 'a function', 'none')
    let fReconn = rd('reconn', null, isfun, 'a function', 'none')


    //notifyNoFuncs, 取得函數名單失敗之唯一出口: 通知opt.error, 沒有可用者則於opt.debug為true時警告, 每個行程一次(由rd.warn去除重複), 訊息為固定詞彙; 已關閉者皆不做
    function notifyNoFuncs(err) {
        if (closed) {
            return
        }
        if (fError === null) {
            rd.warn('error', 'a function to receive why the function list can not be obtained', 'none')
        }
        notify(fError, err)
    }


    //send, 送出請求並回傳axios之結果; ctx.badUrl記錄是否因網址無效而失敗
    function send(data, signal, ctx) {

        //headers
        let headers = {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${encodeURIComponent(token)}`, //token可為任意文字, 標頭只能放ASCII故編碼
        }

        //picked, 全域攔截器自行指定之adapter
        let picked = null

        //sendBy, 自包之adapter: 全域攔截器與axios.defaults皆已套用完畢, 於此寫回本套件之token與本體, 並判定失敗是否因網址無效
        async function sendBy(config) {
            try {

                //rewrite, 並刪去描述原本體之標頭
                config.data = data
                config.auth = undefined
                config.headers.delete(['Content-Length', 'Content-Encoding'])
                config.headers.set(headers, true)

                //ad, picked只用一次: 其為包一層原adapter而再轉呼叫本函數者, 改用全域之adapter, 否則無窮遞迴
                let ad = axios.getAdapter(picked || axios.defaults.adapter, config)
                picked = null
                return await ad(config)

            }
            catch (err) {
                ctx.badUrl = !isUsableUrl(config)
                throw err
            }
        }

        return axios({
            method: 'POST',
            url,
            data,
            headers,
            signal,
            adapter: sendBy,
            responseType: '', //同未設定: 回覆由axios依內容解讀為JSON, 不受頁面所設axios.defaults.responseType影響, 否則取不到函數名單而一直重試

            //transformRequest, data已為JSON字串, 不經axios再次處理; 其執行於攔截器之後、取用adapter之前且this為請求設定, 故於此把攔截器所指定之adapter記下並換回自包者
            transformRequest: [function(d) {
                if (this.adapter !== sendBy) {
                    picked = this.adapter
                    this.adapter = sendBy
                }
                return d
            }],

        })
    }


    //execFunction, 呼叫伺服器端函數; isGetFuncs為true時為取得函數名單, 其回覆不是一般物件者交由呼叫端判定形狀
    function execFunction(func, input = null, isGetFuncs = false, ctx = {}) {
        let pmm = genPm()

        //data, input無法序列化(如BigInt、循環參照)或序列化後消失(函數、Symbol、toJSON回傳undefined)者為null; 已關閉者不序列化
        let data = closed ? null : packField({ clientId, func }, 'input', input)

        //check, 已關閉; 須於序列化之後判定, 因input之toJSON或存取器可能於序列化途中呼叫close
        if (closed) {
            pmm.reject(genErr('W_COMOR_CLOSED', `client is closed, can not call: ${func}`))
            return pmm
        }

        //check, 無法傳輸者不送出
        if (data === null) {
            pmm.reject(genErr('W_COMOR_INVALID_INPUT', 'can not serialize input'))
            return pmm
        }

        //pending, close時使其失敗並中止請求
        let pending = { reject: pmm.reject, ac: new AbortController() }
        pendings.add(pending)

        send(data, pending.ac.signal, ctx)
            .then(function(res) {
                let r = get(res, 'data')
                if (get(r, 'reject') === true) {
                    //伺服器端表示函數沒有正常完成, 以該output reject
                    pmm.reject(r.output)
                }
                else if (r === null || r === undefined || (!isGetFuncs && !isPlainObj(r))) {
                    //不是本套件伺服器之回覆, 如反向代理回網頁
                    pmm.reject('can not connection')
                }
                else {
                    pmm.resolve(r.output)
                }
            }, function(err) {
                let r = get(err, 'response.data')
                if (isPlainObj(r) && has(r, 'output')) {
                    pmm.reject(r.output)
                }
                else {
                    pmm.reject([undefined, null, ''].includes(r) ? 'can not connection' : r) //本文為false、0者照交
                }
            })
            .finally(function() {
                pendings.delete(pending)
            })

        return pmm
    }


    //genFunc, 建立呼叫伺服器端函數func之函數
    function genFunc(func) {
        return function(input) {
            return execFunction(func, input)
        }
    }


    //core, 取得函數名單; 已關閉者(如於opt.reconn內呼叫close)由execFunction拒絕, 不送出請求
    function core(isFirst) {

        //fail, 取得函數名單失敗之唯一出口: 先排定重試再通知, 使於opt.error內呼叫close時能清除該計時器
        let ctx = { badUrl: false }
        function fail(err) {
            if (closed) {
                return
            }
            if (isFirst && ctx.badUrl) {
                pm.reject(new Error(ERR_URL))
                return
            }
            reconn() //不能reject否則無法reconn
            notifyNoFuncs(err)
        }

        //getFuncs, 成功與失敗之分支互斥, 每次嘗試恰通知一次
        execFunction('getFuncs', null, true, ctx)
            .then(function(data) {

                //check, 回覆送達後才呼叫close者, 建構Promise維持不落定
                if (closed) {
                    return
                }

                //funcs
                let funcs = get(data, 'funcs')

                //check, 須為陣列(允許空陣列)
                if (get(data, 'sys') !== 'sys' || !isarr(funcs)) {
                    fail('no funcs')
                    return
                }

                pm.resolve(bindFuncs(funcs, genFunc))

            }, fail)

    }


    //reconn
    function reconn() {
        timer = setTimeout(function() {
            notify(fReconn)
            core(false)
        }, 1000)
    }


    //core
    core(true)


    return pm
}


export default WComorHapiClient
