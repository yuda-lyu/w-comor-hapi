import Hapi from '@hapi/hapi'
//import Inert from '@hapi/inert' //提供靜態檔案
import filter from 'lodash-es/filter.js'
import get from 'lodash-es/get.js'
import uniqBy from 'lodash-es/uniqBy.js'
import isEqual from 'lodash-es/isEqual.js'
import each from 'lodash-es/each.js'
import pickBy from 'lodash-es/pickBy.js'
import isObject from 'lodash-es/isObject.js'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getDiag from 'wsemi/src/getDiag.mjs'
import pm2resolve from 'wsemi/src/pm2resolve.mjs'
import pmTimeout from 'wsemi/src/pmTimeout.mjs'
import cvErr from 'wsemi/src/cvErr.mjs'
import genID from 'wsemi/src/genID.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'
import genClose from './util/genClose.mjs'
import packResult from './util/packResult.mjs'


//MAX_MESSAGE_BYTES, 單次請求本體之位元組上限之預設值(100MB)
let MAX_MESSAGE_BYTES = 104857600


//DISCARD_MS, 宣告之本體超過上限時, 收下並丟棄剩餘本體之時限(60秒), 使請求端收得到413
let DISCARD_MS = 60 * 1000


//STATUS_ERRS, 伺服端自己之4xx錯誤對外之固定訊息, 未列者為'bad request'
let STATUS_ERRS = {
    401: 'can not authenticate token',
    408: 'request timeout',
    413: 'payload too large',
    415: 'unsupported media type',
}


//isTimeout, 只用於選擇診斷標籤: 拒絕值可為任何值, 讀取拋錯者視為否, 不使該次請求失去回覆
function isTimeout(err) {
    try {
        return get(err, 'code') === 'TIMEOUT'
    }
    catch (e) {
        return false
    }
}


//sendReply, 回覆之唯一出口: 鍵只有output(undefined時不帶)與reject(只在失敗時為true), 不以請求內容為底; 無法傳輸者(含經序列化後消失者)由packResult改以序列化失敗回覆
function sendReply(h, output, reject = false, status = 200) {
    return h.response(packResult(undefined, { output, reject })).type('application/json').code(status)
}


//sendDeny, 驗證不通過之回覆, HTTP規定401須帶WWW-Authenticate
function sendDeny(h) {
    return sendReply(h, { err: 'can not authenticate token' }, true, 401).header('www-authenticate', 'Bearer')
}


//getToken, 由標頭Authorization: Bearer <encodeURIComponent(token)>取得token: 沒有標頭或不是此格式為'', 無法還原為null
function getToken(req) {
    let m = /^Bearer +(\S+) *$/i.exec(get(req, 'headers.authorization', ''))
    if (m === null) {
        return ''
    }
    try {
        return decodeURIComponent(m[1])
    }
    catch (err) {
        return null
    }
}


//snapObj, 一般物件之淺層複本, 非一般物件或讀取拋錯者為null
function snapObj(v) {
    try {
        return isPlainObj(v) ? { ...v } : null
    }
    catch (err) {
        return null
    }
}


//getInfo, 請求資訊(hapi之req.info)之純資料複本: req.info帶有hapi之請求物件, 由其標頭可取得token, 故不交出; 不是由hapi建立而沒有toJSON者只取自有之原始值
function getInfo(info) {
    if (isfun(get(info, 'toJSON'))) {
        return JSON.parse(JSON.stringify(info))
    }
    return pickBy({ ...info }, (v) => !isObject(v))
}


//getRouteName, 錯誤訊息內指名路由之文字, 如'GET /a', 'GET,POST /a', 缺少或不是非空字串之部分為'?'
function getRouteName(route) {
    let ms = isarr(route.method) ? route.method : [route.method]
    let method = ms.length > 0 && ms.every(isestr) ? ms.join(',') : '?'
    let path = isestr(route.path) ? route.path : '?'
    return `${method} ${path}`
}


//isLoginOptions, gate為'login'之路由其設定可否併入驗證: options須未給或為一般物件且無ext.onPreAuth, 且不以hapi之舊鍵config給設定
function isLoginOptions(route) {
    if (route.config !== undefined) {
        return false
    }
    if (route.options === undefined || route.options === null) {
        return true
    }
    let options = snapObj(route.options)
    return options !== null && get(options, 'ext.onPreAuth') === undefined
}


//readRoutes, 檢查opt.routes之每條路由並回傳淺層複本陣列(不改呼叫端之物件), 有誤者一次列出全部並拋錯
function readRoutes(routes) {

    //rs
    let rs = Array.from(routes, snapObj)

    //names, 符合f之路由於訊息內之鍵名
    let names = (f, key) => {
        return rs.map((v, i) => f(v) ? `opt.routes[${i}]${key}` : '').filter(isestr).join(', ')
    }

    //check, 元素
    let bad = names((v) => v === null, '')
    if (bad !== '') {
        throw new Error(`invalid ${bad}: must be a plain object`)
    }

    //check, gate
    let isBadGate = (v) => v.gate !== 'public' && v.gate !== 'login'
    bad = names(isBadGate, '.gate')
    if (bad !== '') {
        throw new Error(`invalid ${bad}: must be 'public' or 'login' (${rs.filter(isBadGate).map(getRouteName).join(', ')})`)
    }

    //check, options
    bad = names((v) => v.gate === 'login' && !isLoginOptions(v), '.options')
    if (bad !== '') {
        throw new Error(`invalid ${bad}: must be a plain object without ext.onPreAuth`)
    }

    return rs
}


//holdBody, 使接收請求本體之各串流(含其後之解壓)恆有error之監聽; hapi自己之監聽照常作用
function holdBody(src) {
    let pipe = src.pipe
    src.pipe = function(dest, opt) {
        dest.on('error', function() {})
        holdBody(dest)
        return pipe.call(src, dest, opt)
    }
}


//holdStream, 處理函數所回傳者為串流(或以串流為內容之回覆)時, 使其恆有error之監聽; 於hapi取用之前已出錯者, 待其取用後再通知一次, 使該次請求得以結束
function holdStream(r) {
    for (let v of [r, get(r, 'source')]) {
        if (isfun(get(v, 'pipe')) && isfun(get(v, 'on'))) {
            let pipe = v.pipe
            let taken = false //hapi是否已取用
            let errs = [] //取用之前之錯誤
            v.on('error', function(err) {
                if (!taken) {
                    errs.push(err)
                }
            })
            v.pipe = function(...args) {
                taken = true
                if (errs.length > 0) {
                    process.nextTick(() => v.emit('error', errs[0])) //hapi於同一輪內掛妥其監聽
                }
                return pipe.apply(v, args)
            }
        }
    }
    return r
}


//wrapHandler, 路由之處理函數改為經holdStream者, 不改呼叫端之物件; 設定為函數者(由hapi呼叫而取得設定)改其結果, 沒有處理函數或為inert等之設定物件者原樣
function wrapHandler(o) {
    if (isfun(o)) {
        return function(...args) {
            return wrapHandler(o.apply(this, args))
        }
    }
    if (!isPlainObj(o)) {
        return o
    }
    let r = { ...o }
    if (isfun(o.handler)) {
        r.handler = async function(...args) {
            return holdStream(await o.handler.apply(this, args))
        }
    }
    each(['options', 'config'], function(k) {
        if (k in r) {
            r[k] = wrapHandler(r[k])
        }
    })
    return r
}


/**
 * 建立http API伺服器
 *
 * 讀取opt時不複製opt(外部傳入之hapi伺服器實例不能深拷貝)、不寫回opt，只讀opt之自有屬性，每鍵只讀一次(給了opt.onClientChange時，另淺層複製一次opt以傳給該函數)。選配之鍵給了而無效時視為未給並取預設(opt.debug為true時另輸出警告)；port、host、serverHapi、authenticate、filterFuncs與routes內各路由之gate給了而無效(或未寫gate)即拒，因其取預設會綁到非預期之位址，或變成不驗證、不過濾；opt本身須為一般物件(undefined與null視為未給)。無效者以固定訊息reject所回傳之Promise，不同步拋錯，此時不綁埠、不掛路由。
 *
 * 驗證：token由標頭Authorization: Bearer <encodeURIComponent(token)>取得，沒有標頭或格式不符者token為空字串，無法還原者一律不通過。驗證於讀取、解壓、解析請求本體之前完成；不通過者回HTTP 401。請求本體只收application/json(沒有content-type之請求視為JSON)，並以opt.maxMessageBytes限制大小(對解壓後計算)，已通過驗證而宣告之大小超過上限者，收下並丟棄剩餘本體至多60秒再回HTTP 413。
 *
 * 回覆：一律為JSON，鍵只有output與reject，不含請求之任何內容。函數正常完成時為{ output }(回傳undefined時不帶output)；凡函數沒有正常完成者一律帶reject: true，使用者端據此以該output reject：
 * 驗證不通過為HTTP 401與output為{ err: 'can not authenticate token' }；
 * 請求本體之後還有不合語法之內容者，回HTTP 400而服務照常；其餘為HTTP 200：找不到函數或該token不可用為{ err: 'can not find function' }，opt.filterFuncs失敗為{ err: 'can not filter functions' }，請求本文不是JSON物件為{ err: 'invalid request: must be a JSON object' }(任何一層有名為__proto__之鍵者為HTTP 400與'bad request')，函數之回傳值無法經JSON傳輸(經序列化後消失者：函數、Symbol、toJSON回傳undefined者；或無法序列化者：BigInt、循環參照、toJSON拋錯)為{ err: 'can not serialize output' }，函數自身拋錯或reject為wsemi cvErr之結果{ err, name, code }(err恆為非空字串；name、code僅於拋出值為錯誤時可能有；不含stack與cause；憑證會先遮蔽)；
 * 伺服器自己之錯誤保留HTTP狀態碼，output為{ err }之固定訊息：'bad request'、'request timeout'、'payload too large'、'unsupported media type'、'internal server error'；close()之後掛於外部伺服器之路由回HTTP 503與{ err: 'server is closed' }。
 * 例外：外部伺服器自己之onRequest、onPreResponse擴充拋錯或中止者，回覆為該伺服器所給之形狀。
 *
 * 診斷：未設驗證與opt.funcs含保留名稱getFuncs之提示(於啟動時各輸出一次)、檢查函數之失敗、opt.onClientChange之失敗，以及處理請求時未料之拋錯，皆以(label, { fn, reason, errType, errCode }, err)交opt.funLog，未給函數則以console.warn輸出前兩個引數(opt.logDetail為true時第2引數改為遮蔽憑證後之錯誤)，不受opt.debug影響，不拋出亦不影響請求。label為固定詞彙，reason為'noAuthenticate'、'reservedName'、'authenticate'、'filterFuncs'、'onClientChange'或'execFunction'，errCode只在wsemi允許之代碼時才有；第1、2引數不含錯誤訊息文字，第3引數為遮蔽憑證後之錯誤，含錯誤訊息文字。opt之鍵無效之警告則以(msg, { fn, reason, key })交同一opt.funLog，兩種形狀並存。
 *
 * @param {Object} opt 輸入設定參數物件
 * @param {Object} [opt.serverHapi=null] 輸入hapi伺服器物件，若提供，本服務於建構當下將api加入該伺服器之route，此時不另行建立伺服器，也不使用opt.routes(自訂路由由該伺服器自理)，opt.port與opt.host仍檢查但不使用。使用外部hapi伺服器時，需開啟跨域功能(自訂允許標頭清單者須含Authorization)，或是使用nginx反向代理轉入api請求。該伺服器以routes.ext設之全路由擴充照常生效：其onPreAuth先於本套件之驗證執行，onPreResponse於本套件轉換錯誤之後執行；以server.rules給之ext.onPreAuth、ext.onPreResponse對本套件之路由不生效，把關請改用routes.ext或server.ext。本套件之路由發生伺服器端錯誤時，該伺服器不發出request之錯誤事件，請由opt.funLog取得(reason為'execFunction')。該伺服器之routes.payload設output為'stream'或parse為false者，本服務不可用。給了而無route函數者以invalid opt.serverHapi: must be a hapi server拒絕，假值視為未給，預設null
 * @param {Integer} [opt.port=8080] 輸入http API伺服器所在port，須為0至65535之整數(整數字串亦可)，0代表由系統配發(實際埠取自回傳之port)，給了而無效者拒絕(不改用預設)，預設8080
 * @param {String} [opt.host=null] 輸入http API伺服器綁定之位址，須為非空字串，給了而無效者拒絕，只供本機使用者應設'127.0.0.1'，預設null代表綁定全部介面
 * @param {String} [opt.apiName='api'] 輸入http API伺服器網址的api名稱，需為非空字串，預設'api'
 * @param {Function} [opt.authenticate=null] 輸入使用者身份認證函數，函數會傳入token，可直接回傳值或回傳Promise，結果恰為true才通過，其他任何值(含1、'true'、使用者物件)皆不通過。要表達不通過請回false；拋錯、reject、逾opt.checkTimeoutMs未完成，以及結果不是布林，亦為不通過，但代表檢查本身失敗而會留診斷紀錄。給了而非函數者以invalid opt.authenticate: must be a function拒絕，預設null代表不驗證，任何能連線者皆可使用，啟動時會輸出一次提示
 * @param {Integer} [opt.checkTimeoutMs=10000] 輸入opt.authenticate與opt.filterFuncs各別之時限毫秒數，須為1至2147483647之整數(整數字串亦可)。同步函數執行中無法中斷，時限對其無效；逾時之非同步函數仍會在背景跑完，其結果捨棄。預設10000
 * @param {Function} [opt.filterFuncs=null] 輸入依token過濾可用函數名稱之函數，函數會傳入token與全部函數名稱陣列之複本，回傳為可用函數名稱之陣列(或其Promise)，非函數名稱之元素會被略過。每次getFuncs與每次呼叫(含不存在之函數)皆依該次之token執行，結果只對該token有效；拋錯、reject、逾opt.checkTimeoutMs未完成，或結果不是陣列者，該次請求以固定訊息拒絕並留診斷紀錄。給了而非函數者以invalid opt.filterFuncs: must be a function拒絕，預設null代表全部函數皆可用
 * @param {Function} [opt.onClientChange=null] 輸入使用者連線變更時之監聽函數，函數會傳入(clients, opt)，clients為本套件之api路由上處理中之請求之陣列之複本(不含opt.routes與外部伺服器之其他路由)，同一clientId者計為一筆，沒有clientId者每個請求各計一筆而以connId區分，連線中斷者即移除並通知，不等其函數完成(該函數照常執行到完成)，元素為{ clientId, connId, data: { headers, info } }(clientId非字串者為''，headers不含authorization，info為hapi請求資訊(remoteAddress等)之純資料複本，不含請求物件)，opt為生效設定之淺層複本(含預設後之apiName、routes，與實際監聽之port；使用外部伺服器時port為設定值)。只計入已通過驗證且本文為JSON物件之請求。其拋錯或回傳被拒絕之Promise時不影響請求，改交診斷，預設null
 * @param {Object} [opt.funcs={}] 輸入伺服器端供使用者端呼叫之函數物件，須為一般物件，各key為函數名稱，對應value為函數本體，非函數之成員不開放，類別實例、陣列等非一般物件視為未給，無法讀取者(讀取opt.funcs或其成員即拋錯、已撤銷之Proxy)以invalid opt.funcs: must be a readable object拒絕。名稱getFuncs為保留名稱(使用者端以此取得函數名單)，不列入名單，有此函數者於啟動時提示一次，不受opt.debug影響，其餘函數照常。各函數只收到使用者端給之單一物件input，回傳值或Promise，可通過resolve與reject回傳結果，函數內之this為含全部成員之物件(opt.funcs於建立時之淺層複本)。名單與各函數於建立時取一次，其後增加、刪除或改寫opt.funcs之成員者不影響本服務。函數不知道呼叫者是誰，input內自報之身分不可當成授權依據；opt.filterFuncs限制的是能呼叫哪些函數，不是能動哪些資料。使用者端以路徑解讀名稱(a.b與a["b"]同指一處，只提供其一)，一個名稱可為另一名稱之前段(如user與user.group)，與次序無關，惟下層名稱與函數本身之屬性同名者(如有user時之user.name、user.length)，以及任一段為__proto__、constructor或prototype者，使用者端不提供。名稱勿取為then(含["then"]等同一路徑之寫法)：使用者端之操作物件由Promise交出，有名為then之函數會被當成Promise而永不落定，故使用者端不提供該名稱，預設{}
 * @param {Array} [opt.routes=[]] 輸入伺服器額外掛載routes陣列，各元素為hapi之路由設定物件，並須以gate寫明誰能使用：'public'為任何人可用，'login'為須通過與api相同之驗證(不通過者之回覆亦相同)。缺少gate或為其他值者不能啟動，錯誤訊息一次列出全部不合之路由。gate為'login'者其options須為一般物件，不可帶ext.onPreAuth，亦不可用舊鍵config。沒有[須某權限]之類別，須某權限者由該路由之處理函數自行判斷。處理函數交出之串流開啟或關閉失敗時，服務照常，預設[]
 * @param {Integer} [opt.maxMessageBytes=104857600] 輸入單次請求本體之位元組上限，對解壓後計算，須為1至2147483647之整數(整數字串亦可)，超過者回HTTP 413。只適用於本套件之api路由，opt.routes之各路由由其options.payload設定。預設104857600(100MB)
 * @param {Boolean} [opt.debug=false] 輸入是否於選配之鍵給了而無效，或給了未宣告之鍵時輸出警告，debug、funLog、logDetail三鍵本身無效者除外(取預設而不警告)，每個行程對同一選項各一次，須恰為true才生效，預設false
 * @param {Boolean} [opt.logDetail=false] 輸入未給opt.funLog時，console之診斷是否改輸出遮蔽憑證後之錯誤(含錯誤訊息文字)，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告與診斷之輸出函數，引數之兩種形狀見上，其拋錯與回傳之rejection皆忽略，未給則用console.warn，預設null
 * @returns {Promise} 回傳Promise，於開始監聽後resolve為伺服器控制物件{ port, close }，port為實際監聽之埠，使用外部伺服器時為null。close為函數，回傳Promise，重複呼叫(含關閉途中於opt.onClientChange內呼叫者)回同一個Promise，關閉動作恰一次：自建之伺服器停止監聽，執行中之呼叫至多等5秒；外部伺服器不停止，只使本服務之路由其後一律回HTTP 503(該路由仍留在該伺服器上，同一伺服器要再掛入本套件者須換opt.apiName)，關閉前已開始之呼叫照常完成。opt無效，或啟動失敗(埠被占用、host無法解析、路由被hapi拒收等，為原錯誤並保留code)時reject，故須await或以.catch處理，否則會成為未處理之rejection而使行程結束
 * @example
 *
 * import WComorHapiServer from 'w-comor-hapi/dist/w-comor-hapi-server.umd.js'
 *
 * function random(min, max) {
 *     return Math.floor(Math.random() * max) + min
 * }
 *
 * let opt = {
 *     port: 8080,
 *     apiName: 'api',
 *     authenticate: async (token) => {
 *         //只有true才通過, 其他一律不通過
 *         return ['token-of-user', 'token-of-admin'].includes(token)
 *     },
 *     filterFuncs: async (token, funcs) => {
 *         //逐一列出各使用者可呼叫之函數, 未列者(含日後新增之函數)一律不開放
 *         let allow = ['group.plus', 'group.div', 'add', 'minu']
 *         if (token === 'token-of-admin') {
 *             allow = [...allow, 'reset']
 *         }
 *         return funcs.filter((v) => allow.includes(v))
 *     },
 *     onClientChange: function(clients, opt) {
 *         console.log(`Server[port:${opt.port}] now clients: ${clients.length}`)
 *     },
 *     funcs: {
 *         'group.plus': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 * p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'group.div': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 / p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'add': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 + p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'reset': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 + p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *         'minu': function({ p1, p2 }) {
 *             return new Promise(function(resolve, reject) {
 *                 setTimeout(function() {
 *                     resolve(p1 - p2)
 *                 }, random(100, 3000))
 *             })
 *         },
 *     },
 *     routes: [
 *         {
 *             method: 'GET',
 *             path: '/code',
 *             gate: 'public', //任何人可用, 須通過驗證者改為'login'
 *             handler: function (req, res) {
 *                 //console.log(req)
 *                 return 'get code query: ' + JSON.stringify(req.query)
 *                 //http://localhost:8080/code?a=1&bb=23.45
 *                 // => get code query: {"a":"1","bb":"23.45"}
 *             }
 *         },
 *     ],
 * }
 *
 * new WComorHapiServer(opt)
 *     .then(function(srv) {
 *         console.log(`Server[port:${srv.port}] is ready`)
 *         //srv.close()可關閉伺服器
 *     })
 *     .catch(function(err) {
 *         console.log('server: can not start', err)
 *     })
 *
 */
function WComorHapiServer(opt) {
    let conns = []
    let clients = []
    let server = null //自建之hapi伺服器, 使用外部伺服器時為null
    let closed = false //是否已呼叫close
    let passed = new WeakMap() //已通過驗證之請求, key為hapi之請求物件, value為{ token, clearBodyTimer }


    //tag, 診斷標籤與警告之前綴
    let tag = 'w-comor-hapi WComorHapiServer'


    //core, async函數於第一個await之前為同步執行, 故外部伺服器於建構當下即完成掛載, 其內拋錯皆成為所回傳Promise之reject
    async function core() {


        //rd, 讀取opt, 不複製opt(外部傳入之hapi伺服器實例不能深拷貝), 不寫回opt
        let rd = getOptReader(tag, opt, {
            known: ['serverHapi', 'port', 'host', 'apiName', 'authenticate', 'checkTimeoutMs', 'filterFuncs', 'onClientChange', 'funcs', 'routes', 'maxMessageBytes', 'debug', 'logDetail', 'funLog'],
        })


        //port, host, 給了而無效即拒(綁定位址為安全相關, 不取預設); 使用外部伺服器時仍檢查, 只是不使用
        let port = rd.strictInt('port', 8080, { use: 'listenPort' }, 'an integer from 0 to 65535')
        let host = rd.strict('host', null, isestr, 'a non-empty string')


        //serverHapi, 外部hapi伺服器, 保留參照; 給了而無route、ext函數者即拒(取預設會改為自行建立伺服器而綁埠), 假值(false等)視為未給
        let serverHapi = rd.read('serverHapi') || null
        if (serverHapi !== null) {
            let b = false
            try {
                b = isfun(serverHapi.route) && isfun(serverHapi.ext)
            }
            catch (err) {
                //讀取拋錯視為不可用
            }
            if (!b) {
                throw new Error('invalid opt.serverHapi: must be a hapi server')
            }
        }


        //apiName, routes, maxMessageBytes
        let apiName = rd('apiName', 'api', isestr, 'a non-empty string', '\'api\'')
        let routes = rd('routes', [], isarr, 'an array', '[]')
        let maxMessageBytes = rd.int('maxMessageBytes', MAX_MESSAGE_BYTES, { min: 1, max: 2147483647 }, 'an integer from 1 to 2147483647')


        //authenticate, filterFuncs, 安全相關(驗證與可用函數之把關), 給了而非函數即拒(取預設會變成不驗證、不過濾而fail-open); onClientChange, 非函數視為未給
        let fnAuthenticate = rd.strict('authenticate', null, isfun, 'a function')
        let fnFilter = rd.strict('filterFuncs', null, isfun, 'a function')
        let checkTimeoutMs = rd.int('checkTimeoutMs', 10000, { use: 'timer', min: 1 }, 'an integer from 1 to 2147483647')
        let fnOnClientChange = rd('onClientChange', null, isfun, 'a function', 'none')


        //diag, 診斷之唯一出口: opt.funLog為函數則交之, 否則console.warn, 不以debug為條件, 永不拋錯; 不把opt直接交給getDiag, 因其會讀到繼承鍵
        let diag = getDiag({ funLog: rd.read('funLog'), logDetail: rd.read('logDetail') }, { safeKeys: ['fn', 'reason'] })


        //report, 回報執行期失敗
        function report(reason, what, err) {
            diag(`[${tag}] ${what} failed`, { fn: tag, reason, ...diag.brief(err) }, () => err, 'warn')
        }


        //fo, opt.funcs於建立時之淺層複本, 含非函數之成員, 為各函數內之this
        //給了而讀不到者(讀取即拋錯, 或取其原型即拋錯如已撤銷之Proxy)拒絕, 其餘非一般物件者視為未給
        rd.strict('funcs', null, (v) => Object.getPrototypeOf(v) !== undefined, 'a readable object')
        let fo = {}
        try {
            fo = Object.assign({}, rd('funcs', {}, isPlainObj, 'a plain object', '{}'))
        }
        catch (err) {
            throw new Error('invalid opt.funcs: must be a readable object')
        }


        //fns, 開放之函數(名稱對應函數本體), 只含值為函數者; 名單與函數本體皆於建立時一次取妥, 其後增刪改opt.funcs或this之成員皆不影響已建立之服務
        let fns = new Map(Object.entries(fo).filter((v) => isfun(v[1])))


        //hasReserved, getFuncs為使用者端取得函數名單所用之保留名稱, 同名之函數無法被呼叫, 故不列入名單並於啟動時提示
        let hasReserved = fns.delete('getFuncs')


        //funcs, 全部可用函數名稱, 依opt.funcs之次序, 其後不再改動(各token可用之函數另由getAllowedFuncs依token取得); 空字串不能作為呼叫之名稱, filterFuncs所給者亦不採
        let funcs = Array.from(fns.keys())
        fns.delete('')


        //routesMount, 額外掛載之路由, 使用外部伺服器時不用、不檢
        let routesMount = serverHapi === null ? readRoutes(routes) : []


        //optView, 傳給onClientChange之opt: 呼叫端opt之淺層複本並帶入生效之apiName、routes(不改呼叫端opt), 僅在有onClientChange時才複製, opt含拋錯之存取器(getter)時不複製其他鍵
        let optView = {}
        if (isfun(fnOnClientChange) && rd.opt === 'object') {
            try {
                optView = Object.assign({}, opt)
            }
            catch (err) {
                //opt含拋錯之存取器(getter)時, optView維持{}, 不複製其他鍵
            }
        }
        optView.apiName = apiName
        optView.routes = routes


        //callCheck, 呼叫使用方之檢查函數: 同步拋錯、reject、逾時皆轉為{ state, msg }, 只會resolve
        function callCheck(fn, ...args) {
            return pm2resolve((...a) => pmTimeout(Promise.resolve(fn(...a)), checkTimeoutMs))(...args)
        }


        //authenticate, 結果恰為true才通過; 不通過之原因只記在伺服端, 對外看不出是哪一種
        async function authenticate(token) {
            if (fnAuthenticate === null) {
                return true
            }
            let r = await callCheck(fnAuthenticate, token)
            if (r.state !== 'success') {
                report('authenticate', isTimeout(r.msg) ? 'authenticate (timeout)' : 'authenticate', r.msg)
                return false
            }
            if (r.msg !== true && r.msg !== false) {
                report('authenticate', 'authenticate (result is not a boolean)', new Error('invalid authenticate result: must be true or false'))
            }
            return r.msg === true
        }


        //getAllowedFuncs, 依token取得該token可用之函數名稱, 只會resolve, 取不到者(拋錯、reject、逾時、非陣列)回null而原因只交report; 過濾結果只對該token有效, 傳入filterFuncs者為複本故其就地修改不影響共用之funcs
        async function getAllowedFuncs(token) {
            if (fnFilter === null) {
                return funcs
            }
            let r = await callCheck(fnFilter, token, funcs.slice())
            if (r.state !== 'success') {
                report('filterFuncs', isTimeout(r.msg) ? 'filterFuncs (timeout)' : 'filterFuncs', r.msg)
                return null
            }
            if (!isarr(r.msg)) {
                report('filterFuncs', 'filterFuncs (result is not an array)', new Error('invalid filterFuncs result: must be an array'))
                return null
            }
            try {

                //與開放之函數取交集, 次序與重複照其結果; 用lodash之filter, 不呼叫該陣列自身之方法(可能被改寫或移除)
                return filter(r.msg, (v) => fns.has(v))

            }
            catch (err) {
                //讀取其元素即拋錯
                report('filterFuncs', 'filterFuncs', err)
                return null
            }
        }


        //execFunction, 執行請求, 回傳{ output, reject }: 先取得該token可用之函數名單, 再判定函數名稱, 最後執行
        async function execFunction(token, data) {

            //allows
            let allows = await getAllowedFuncs(token)
            if (allows === null) {
                return { output: { err: 'can not filter functions' }, reject: true }
            }

            //getFuncs
            let func = get(data, 'func')
            if (func === 'getFuncs') {
                return { output: { sys: 'sys', funcs: allows } }
            }

            //check, 須為opt.funcs之函數名稱且為該token可用者
            if (!(isestr(func) && fns.has(func) && allows.includes(func))) {
                return { output: { err: 'can not find function' }, reject: true }
            }

            //call func in opt.funcs, 函數自身之拋錯或reject屬結果內容, 照舊回給使用者端
            try {
                return { output: await Reflect.apply(fns.get(func), fo, [get(data, 'input')]) }
            }
            catch (err) {
                return { output: cvErr(err), reject: true }
            }

        }


        //changeConns
        function changeConns() {
            if (!isfun(fnOnClientChange)) {
                return
            }

            //check, 同一clientId之並行請求合併為一筆; 沒有clientId者看不出是否為同一使用者端, 以connId各計一筆
            let clientsNew = uniqBy(conns, (c) => c.clientId || c.connId)
            if (isEqual(clients, clientsNew)) {
                return
            }
            clients = clientsNew

            //onClientChange為使用端函數, 傳入複本使其改動不影響內部; 其拋錯或回傳之rejection不得影響請求(也不得成為unhandled rejection), 失敗交report回報
            try {
                let view = { ...optView, port: server === null ? port : server.info.port }
                Promise.resolve(fnOnClientChange(clients.slice(), view)).catch(function(err) {
                    report('onClientChange', 'onClientChange', err)
                })
            }
            catch (err) {
                report('onClientChange', 'onClientChange', err)
            }

        }


        //startBodyTimer, 限制收完本體之時間, 到期即中斷連線, 回傳清除函數: 宣告之大小超過上限者為丟棄時限; 其餘於limitRead為true時為payload.timeout加1秒, 因hapi對讀取失敗之請求會先收完剩餘本體才回覆, 而收完一事沒有時限
        function startBodyTimer(req, limitRead) {
            let { maxBytes, timeout } = get(req, 'route.settings.payload') || {} //GET路由之payload為null
            let ms = limitRead ? timeout + 1000 : 0
            if (Number(req.headers['content-length']) > maxBytes) {
                ms = DISCARD_MS
            }
            let timer = null
            if (ms > 0 && !req.raw.res.destroyed) { //請求端已斷線者其close事件已發過, 此時設定之計時器沒有機會清除
                timer = setTimeout(function() {
                    req.raw.req.destroy()
                }, ms)
                req.raw.res.once('close', function() {
                    clearTimeout(timer)
                })
            }
            return function() {
                clearTimeout(timer)
            }
        }


        //genGuard, 產生驗證用之onPreAuth, hapi之此階段早於讀取請求本體; api與gate為'login'之路由共用
        function genGuard(limitRead) {
            return async function(req, h) {

                //check, 已關閉
                if (closed) {
                    return sendReply(h, { err: 'server is closed' }, true, 503).takeover()
                }

                //check, 驗證
                let token = getToken(req)
                if (token === null || !(await authenticate(token))) {
                    return sendDeny(h).takeover()
                }

                if (limitRead) { //其餘路由見自建伺服器之onPreAuth
                    holdBody(req.raw.req)
                }
                passed.set(req, { token, clearBodyTimer: startBodyTimer(req, limitRead) })
                return h.continue
            }
        }


        //cvBoom, 伺服端自己之錯誤(hapi之Boom)改為固定訊息, 保留狀態碼與標頭; 另組回覆而不改寫該錯誤物件, 因外部伺服器可能把同一個錯誤用於其他路由
        //帶connection: close之錯誤先讓出一輪, 使正在處理之請求告一段落才組回覆, 並以進入時之錯誤為準; 外部伺服器之連線不由本套件處理(見下方clientError), 故於此為之
        async function cvBoom(req, h) {
            let r = req.response
            if (!r.isBoom) {
                return h.continue
            }
            if (r.output.headers.connection === 'close') {
                await new Promise((resolve) => setImmediate(resolve))
            }
            let status = r.output.statusCode
            let err = get(STATUS_ERRS, status, 'bad request')
            if (status >= 500) {
                report('execFunction', 'execFunction', r)
                err = 'internal server error'
            }
            let res = sendReply(h, { err }, true, status)
            each(Object.entries(r.output.headers), function([k, v]) {
                if (k.toLowerCase() !== 'content-type') { //回覆一律為JSON
                    res.header(k, v)
                }
            })
            return res
        }


        //getHostExt, 外部伺服器以routes.ext設之全路由預設擴充(單一物件或陣列); 路由自帶同名擴充時hapi以之取代預設而不合併, 故須自行併入, 否則外部伺服器之把關對api失效
        function getHostExt(type) {
            return get(serverHapi, ['settings', 'routes', 'ext', type], [])
        }


        //api
        let api = {
            path: '/' + apiName,
            method: 'POST',
            options: {
                payload: {
                    maxBytes: maxMessageBytes,
                    timeout: 3 * 60 * 1000, //3分鐘, 注意payload timeout必須小於socket timeout
                    allow: 'application/json',
                },
                timeout: {
                    socket: 5 * 60 * 1000, //5分鐘
                },
                ext: {
                    onPreAuth: [].concat(getHostExt('onPreAuth'), { method: genGuard(true) }), //外部伺服器之把關先於本套件之驗證
                    onPreResponse: [].concat({ method: cvBoom }, getHostExt('onPreResponse')), //外部伺服器所見為已轉換之回覆
                },
            },
            handler: async function (req, h) {

                //check, 第二道保險: 沒有通過驗證之紀錄即視為驗證不通過
                let ps = passed.get(req)
                if (ps === undefined) {
                    return sendDeny(h)
                }
                ps.clearBodyTimer()

                //check
                let data = req.payload
                if (!isPlainObj(data)) {
                    return sendReply(h, { err: 'invalid request: must be a JSON object' }, true)
                }

                //headers, 剔除authorization, 使token不進入onClientChange與使用方之紀錄
                let headers = { ...req.headers }
                delete headers.authorization

                //conn
                let clientId = get(data, 'clientId')
                let conn = {
                    clientId: isestr(clientId) ? clientId : '',
                    connId: genID(),
                    data: {
                        headers,
                        info: getInfo(req.info),
                    },
                }

                //leave, 移除該筆, 重複呼叫無作用
                let leave = function() {
                    conns = conns.filter((c) => c !== conn)
                    changeConns()
                }

                //push, 使用者端離開(連線中斷)時即移除, 不等函數完成; 已離開者其close事件已發過, 故不列入
                let res = get(req, 'raw.res')
                if (get(res, 'destroyed') !== true) {
                    conns.push(conn)
                    res?.once('close', leave)
                    changeConns()
                }

                //execFunction, 使用者端離開後函數仍執行到完成
                try {
                    let { output, reject } = await execFunction(ps.token, data)
                    return sendReply(h, output, reject)
                }
                finally {
                    leave()
                }
            },
        }


        //hint, 未設驗證與opt.funcs含保留名稱之提示, 於全部選項檢查通過之後、開始監聽或掛入外部伺服器之前各輸出一次
        function hint() {
            if (fnAuthenticate === null) {
                diag(`[${tag}] no verification is set, anyone who can connect can use this service; set opt.authenticate to require it`, { fn: tag, reason: 'noAuthenticate' }, undefined, 'warn')
            }
            if (hasReserved) {
                diag(`[${tag}] opt.funcs.getFuncs is ignored, getFuncs is a reserved name`, { fn: tag, reason: 'reservedName' }, undefined, 'warn')
            }
        }


        //close, 關閉服務: 自建之伺服器停止監聽並等執行中之請求完成; 外部伺服器不是本套件所有故不停止, 只使本服務之路由其後一律拒絕; 重複呼叫(含關閉途中呼叫者)回同一個Promise
        let close = genClose(async function() {
            closed = true
            if (server !== null) {
                await server.stop({ timeout: 5000 })
            }
        })


        //refuseNoPath, 請求目標不含路徑者(path為空字串)不屬任何路由, 回400而不交給hapi查路由; 其餘一律放行, 故外部伺服器之其他路由不受影響
        function refuseNoPath(req, h) {
            return isestr(req.path) ? h.continue : sendReply(h, { err: 'bad request' }, true, 400).takeover()
        }


        //serverHapi
        if (serverHapi !== null) {
            hint()
            serverHapi.route(api)
            serverHapi.ext('onRequest', refuseNoPath)
            return { port: null, close }
        }


        //server
        let cfg = {
            port,
            routes: {
                cors: true
            },
        }
        if (host !== null) {
            cfg.host = host
        }
        server = Hapi.server(cfg)

        //register inert
        //await server.register(Inert)

        //clientError, 連線上不合語法之內容交hapi處理之前先讓出一輪, 使同一批送達而正在處理之請求先告一段落
        let handlers = server.listener.listeners('clientError')
        server.listener.removeAllListeners('clientError')
        server.listener.on('clientError', function(...args) {
            setImmediate(() => {
                each(handlers, (f) => {
                    f.apply(this, args)
                })
            })
        })

        //ext
        server.ext('onRequest', refuseNoPath)
        server.ext('onPreAuth', function(req, h) { //api於其驗證通過後才處理(見genGuard); 以串流接收本體之路由由其處理函數負責
            let payload = req.route.settings.payload //GET路由為null
            let isApi = req.route.path === api.path && req.route.method === api.method.toLowerCase() //同路徑而不同方法者為使用方之路由
            if (!isApi && payload && payload.output !== 'stream') {
                holdBody(req.raw.req)
            }
            return h.continue
        })

        //route api
        server.route(api)

        //add routes, gate非hapi之設定故剝除, 'login'者掛上與api相同之驗證
        each(routesMount, function({ gate, ...route }) {
            if (gate === 'login') {
                let options = { ...route.options }
                route.options = { ...options, ext: { ...options.ext, onPreAuth: { method: genGuard(false) } } }
            }
            server.route(wrapHandler(route))
        })

        //start
        hint()
        await server.start()

        console.log(`Server running at: ${server.info.uri}`)

        return { port: server.info.port, close }
    }


    return core()
}


export default WComorHapiServer
