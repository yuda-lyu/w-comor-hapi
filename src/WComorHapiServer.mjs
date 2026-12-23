import Hapi from '@hapi/hapi'
//import Inert from '@hapi/inert' //提供靜態檔案
import get from 'lodash-es/get.js'
import uniqBy from 'lodash-es/uniqBy.js'
import isEqual from 'lodash-es/isEqual.js'
import each from 'lodash-es/each.js'
import getOptReader from 'wsemi/src/getOptReader.mjs'
import getDiagBriefErr from 'wsemi/src/getDiagBriefErr.mjs'
import cvErr from 'wsemi/src/cvErr.mjs'
import genPm from 'wsemi/src/genPm.mjs'
import genID from 'wsemi/src/genID.mjs'
import isfun from 'wsemi/src/isfun.mjs'
import isestr from 'wsemi/src/isestr.mjs'
import isarr from 'wsemi/src/isarr.mjs'
import isPlainObj from 'wsemi/src/isPlainObj.mjs'


/**
 * 建立http API伺服器
 *
 * 讀取opt時不複製opt(外部傳入之hapi伺服器實例不能深拷貝)、不寫回opt，只讀opt之自有屬性，每鍵只讀一次，選配之鍵給了而無效時視為未給並取預設(opt.debug為true時另輸出警告)，唯port、serverHapi、authenticate與filterFuncs給了而無效即拒(拋錯；undefined與null視為未給)，因其取預設會綁到非預期之埠或變成不驗證、不過濾；opt本身須為一般物件(undefined與null視為未給)，陣列、函式、類別實例等非一般物件亦拋錯。
 *
 * 執行期失敗之回報：獨立啟動之伺服器其啟動失敗(埠被占用、routes內之路由設定無效等)，以及opt.onClientChange拋錯或回傳之Promise被拒絕時，皆不拋出(不成為unhandled rejection，亦不影響請求與其他連線)，改交opt.funLog(msg, { fn, reason })回報，未給函數則用console.warn；reason為'start'(啟動失敗)或'onClientChange'；msg為固定詞彙加錯誤之安全摘要，如'[w-comor-hapi WComorHapiServer] server start failed (Error EADDRINUSE)'，只含錯誤類別與代碼，不含錯誤訊息、stack與請求內容；啟動失敗後該伺服器不會服務(建構子不回傳控制把手)，須由使用端依回報處理。
 *
 * 回應之錯誤處置：驗證不通過、找不到函數時，回傳output為{ err: 'can not authenticate token' }或{ err: 'can not find function' }(固定詞彙，不回顯token與函數名稱)；伺服器端函數拋錯或reject時，回傳output為wsemi cvErr之結果{ err, name, code }(err恆為非空字串；name、code僅於拋出值為錯誤時可能有，code僅取有限數字或非空字串；不含stack與cause；憑證會先遮蔽，如連線字串之帳密為'***'；拋出函數時err為'[Function]'；取不到文字者err為'unknown error')，並帶reject: true，使用者端據此以該output reject(請求夾帶之reject欄位一律清除，只有真正之失敗才會設定)；驗證函數或opt.filterFuncs拋錯或reject時，驗證視為不通過，過濾則同函數拋錯處置。函數之回傳值無法經JSON傳輸(函數、Symbol、toJSON回傳undefined者，或含BigInt、循環參照、toJSON拋錯者)時，回傳output為{ err: 'can not serialize output' }並帶reject: true(回傳undefined者不屬此類，回應不帶output，使用者端resolve undefined)。
 *
 * @param {Object} opt 輸入設定參數物件
 * @param {Object} [opt.serverHapi=null] 輸入hapi伺服器物件，若提供，本服務將自動加入api至route，此時不另行建立伺服器，也不使用opt.routes。使用外部hapi伺服器時，需開啟跨域功能，或是使用nginx反向代理轉入api請求。給了而無route函數者拋錯，預設null
 * @param {Integer} [opt.port=8080] 輸入http API伺服器所在port，須為1至65535之整數(整數字串亦可)，給了而無效者拋錯(不改用預設)，預設8080
 * @param {String} [opt.apiName='api'] 輸入http API伺服器網址的api名稱，需為非空字串，預設'api'
 * @param {Function} [opt.authenticate=null] 輸入使用者身份認證函數，供伺服器端驗證之用，函數會傳入使用者端連線之token參數，回傳為Promise(亦可直接回傳值)，resolve(true)為驗證通過，resolve(false)為驗證不通過；函數拋錯或reject視為驗證不通過；給了而非函數者拋錯invalid opt.authenticate: must be a function(不改為不驗證)，預設null代表不驗證
 * @param {Function} [opt.filterFuncs=null] 輸入依token過濾可用函數名稱之函數，函數會傳入token與全部函數名稱陣列之複本，回傳為函數名稱陣列(或其Promise)，回傳非陣列視為無可用函數，非函數名稱之元素會被略過。每次getFuncs與每次呼叫皆依該次之token執行，過濾結果只對該token有效；給了而非函數者拋錯invalid opt.filterFuncs: must be a function(不改為全部可用)，預設null代表全部函數皆可用
 * @param {Function} [opt.onClientChange=null] 輸入使用者連線變更時之監聽函數，函數會傳入(clients, opt)，clients為目前連線陣列，opt為生效設定之淺層複本(含預設後之port、apiName、routes，非呼叫端原物件)，其拋錯或回傳被拒絕之Promise時不影響請求，改交funLog回報，預設null
 * @param {Object} [opt.funcs={}] 輸入伺服器端供使用者端呼叫之函數物件，各key為函數名稱，對應value為函數本體，非函數之成員不開放。各函數之輸入需為單一物件，而各函數回傳皆為Promise，可通過resolve與reject回傳結果，函數內之this為含全部成員之物件(opt.funcs於建立時之淺層複本)，須為一般物件，預設{}
 * @param {Array} [opt.routes=[]] 輸入伺服器額外掛載routes陣列，預設[]
 * @param {Boolean} [opt.debug=false] 輸入是否於選配之鍵給了而無效時輸出警告，須恰為true才生效，預設false
 * @param {Function} [opt.funLog=null] 輸入警告與執行期失敗之輸出函數，格式為(msg, { fn, reason, key })=>{}(執行期失敗之回報無key，見上)，其拋錯與回傳之rejection皆忽略，未給則用console.warn。選配之鍵無效之警告須opt.debug為true才輸出，執行期失敗之回報不受opt.debug影響，預設null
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
 *     authenticate: function(token) {
 *         //使用token驗證使用者身份
 *         return new Promise(function(resolve, reject) {
 *             setTimeout(function() {
 *                 resolve(true)
 *             }, 1000)
 *         })
 *     },
 *     filterFuncs: function(token, funcs) {
 *         //使用token驗證使用者身份與過濾可用funcs
 *         return new Promise(function(resolve, reject) {
 *             funcs = funcs.filter(function(v) {
 *                 return v.indexOf('Hide') < 0
 *             })
 *             resolve(funcs)
 *         })
 *     },
 *     onClientChange: function(conns, opt) {
 *         console.log(`Server[port:${opt.port}] now conns: ${conns.length}`)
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
 *         'addHide': function({ p1, p2 }) {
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
 *
 */
function WComorHapiServer(opt) {
    let conns = []
    let clients = []


    //tag, 警告與回報訊息之前綴
    let tag = 'w-comor-hapi WComorHapiServer'


    //rd, 讀取opt, 不複製opt(外部傳入之hapi伺服器實例不能深拷貝), 不寫回opt
    let rd = getOptReader(tag, opt)


    //port, 給了而無效即拒(綁定埠為安全相關, 不取預設), 未給取8080
    let port = rd.strictInt('port', 8080, { use: 'port' }, 'an integer from 1 to 65535')


    //serverHapi, 外部hapi伺服器, 保留參照; 給了而無route函數者拋錯(取預設會改為自行建立伺服器而綁埠), 假值(false等)視為未給
    let serverHapi = rd.read('serverHapi')
    if (serverHapi) {
        if (!isfun(serverHapi.route)) {
            throw new Error('invalid opt.serverHapi: must be a hapi server object')
        }
    }
    else {
        serverHapi = null
    }


    //apiName, routes
    let apiName = rd('apiName', 'api', isestr, 'a non-empty string', '\'api\'')
    let routes = rd('routes', [], isarr, 'an array', '[]')


    //authenticate, filterFuncs, 安全相關(驗證與可用函數之把關), 給了而非函數即拒(取預設會變成不驗證、不過濾而fail-open); onClientChange, 非函數視為未給
    let fnAuthenticate = rd.strict('authenticate', null, isfun, 'a function')
    let fnFilterFuncs = rd.strict('filterFuncs', null, isfun, 'a function')
    let fnOnClientChange = rd('onClientChange', null, isfun, 'a function', 'none')


    //fnLog, 回報執行期失敗之出口: opt.funLog為函數則交之, 否則console.warn(與opt.debug之警告同一出口, 但不以debug為條件)
    let fnLog = rd.read('funLog')


    //fo與funcs, 開放之函數: opt.funcs於建立時之淺層複本(之後opt.funcs被改動不影響), 只開放函數成員, funcs為函數名稱陣列; 呼叫時以fo[func]呼叫, 使函數內this為含全部成員之物件
    let fo = Object.assign({}, rd('funcs', {}, isPlainObj, 'a plain object', '{}'))
    let funcs = Object.keys(fo).filter(function(k) {
        return isfun(fo[k])
    })


    //optView, 傳給onClientChange之opt: 呼叫端opt之淺層複本並帶入生效之port、apiName、routes(不改呼叫端opt), 僅在有onClientChange時才複製, opt含拋錯之存取器(getter)時不複製其他鍵
    let optView = {}
    if (isfun(fnOnClientChange) && rd.opt === 'object') {
        try {
            optView = Object.assign({}, opt)
        }
        catch (err) {
            //opt含拋錯之存取器(getter)時, optView維持{}, 不複製其他鍵
        }
    }
    optView.port = port
    optView.apiName = apiName
    optView.routes = routes


    //report, 回報執行期失敗(伺服器啟動失敗、onClientChange失敗): 訊息只含固定詞彙與錯誤之安全摘要(類別與代碼, 不含錯誤訊息與stack), 交給opt.funLog(函數), 否則console.warn; 本函數永不拋錯, funLog之拋錯與回傳之rejection皆忽略
    function report(reason, what, err) {
        try {
            let msg = `[${tag}] ${what} failed ${getDiagBriefErr(err, { format: 'text' })}`
            if (isfun(fnLog)) {
                Promise.resolve(fnLog(msg, { fn: tag, reason })).catch(function() {})
            }
            else {
                console.warn(msg)
            }
        }
        catch (e) {
            //回報本身不得拋錯
        }
    }


    //authenticate, 驗證函數拋錯或reject一律視為驗證不通過
    async function authenticate(token) {
        if (!isfun(fnAuthenticate)) {
            return true
        }
        try {
            return await fnAuthenticate(token)
        }
        catch (err) {
            return false
        }
    }


    //getAllowedFuncs, 依token取得該token可用之函數名稱, 過濾結果只對該token有效; 傳入filterFuncs者為複本故其就地修改不影響共用之funcs, 回傳非陣列視為無可用函數, 並濾除非函數名稱之元素
    async function getAllowedFuncs(token) {
        if (!isfun(fnFilterFuncs)) {
            return funcs
        }
        let r = await fnFilterFuncs(token, funcs.slice())
        if (!isarr(r)) {
            return []
        }
        return r.filter(function(v) {
            return isestr(v) && funcs.includes(v)
        })
    }


    //isOmitted, 輸出經JSON序列化後會被省略者(函數, Symbol, toJSON回傳undefined): 回覆將缺output鍵, 使用者端會把失敗當成成功而resolve undefined, 故改回序列化失敗; 無法判定(序列化拋錯)者回false, 交回覆時之序列化失敗處理
    function isOmitted(v) {
        try {
            let t = typeof v
            if (t === 'function' || t === 'symbol') {
                return true
            }
            if (v !== null && t === 'object' && isfun(v.toJSON)) {
                return JSON.stringify(v) === undefined
            }
        }
        catch (err) {
            //交回覆時之序列化處理
        }
        return false
    }


    //execFunction
    async function execFunction(data) {
        //console.log(`Server[port:${port}][api:${apiName}]: `, data)

        //reject, 回應之reject旗標只由本函數設定, 請求夾帶者一律清除(否則成功之呼叫會被使用者端當成拒絕)
        delete data['reject']

        //token
        let token = get(data, 'token', '')

        //vd
        let vd = await authenticate(token)

        //check
        if (vd) {

            //func
            let func = get(data, 'func', '')

            //input
            let input = get(data, 'input')

            //try, 取得可用函數與執行函數時之拋錯或拒絕, 以reject旗標回覆, 使用者端之呼叫以該錯誤reject, 不使請求以未預期之500結束
            try {

                //getFuncs
                if (func === 'getFuncs') {

                    //add output, 該token可用之函數
                    data['output'] = { sys: 'sys', funcs: await getAllowedFuncs(token) }

                }
                //call, 須為opt.funcs之函數名稱且為該token可用者
                else if (isestr(func) && funcs.includes(func) && (await getAllowedFuncs(token)).includes(func)) {

                    //call func in opt.funcs
                    let output = await fo[func](input)

                    //add output, undefined維持回覆不帶output鍵; 函數與Symbol等同樣會被省略, 改以序列化失敗回覆
                    if (isOmitted(output)) {
                        data['output'] = { err: 'can not serialize output' }
                        data['reject'] = true
                    }
                    else {
                        data['output'] = output
                    }

                }
                else {
                    //return no func

                    //add output
                    data['output'] = { err: 'can not find function' }

                }

            }
            catch (err) {

                //add output
                data['output'] = cvErr(err)
                data['reject'] = true

            }

        }
        else {
            //return no authenticate

            //add output
            data['output'] = { err: 'can not authenticate token' }

        }

        //delete input, 因input可能很大故回傳數據不包含原input
        delete data['input']

        //return data, 輸出無法序列化(BigInt、循環參照、toJSON拋錯等)時改回可辨識之拒絕, 使請求不以未預期之500結束
        try {
            return JSON.stringify(data)
        }
        catch (err) {
            data['output'] = { err: 'can not serialize output' }
            data['reject'] = true
            return JSON.stringify(data)
        }

    }


    //changeConns
    function changeConns(conns) {
        if (isfun(fnOnClientChange)) {
            let clients_new = uniqBy(conns, 'clientId')
            if (!isEqual(clients, clients_new)) {
                clients = clients_new

                //onClientChange為使用端函數, 其拋錯或回傳之rejection不得影響請求(也不得成為unhandled rejection), 失敗交report回報
                try {
                    Promise.resolve(fnOnClientChange(clients, optView)).catch(function(err) {
                        report('onClientChange', 'onClientChange', err)
                    })
                }
                catch (err) {
                    report('onClientChange', 'onClientChange', err)
                }

            }
        }
    }


    //api
    let api = {
        path: '/' + apiName,
        method: 'POST',
        options: {
            payload: {
                maxBytes: 1000 * 1024 * 1024, //1g
                timeout: 3 * 60 * 1000, //3分鐘, 注意payload timeout必須小於socket timeout
                multipart: true, //hapi 19之後修改multipart預設值為false
            },
            timeout: {
                socket: 5 * 60 * 1000, //5分鐘
            },
        },
        handler: function (req, res) {
            let pm = genPm()

            //connId
            let connId = genID()

            //clientId
            let clientId = get(req.payload, 'clientId')

            //client
            let client = {
                headers: req.headers,
                info: req.info,
            }

            //push
            conns.push({
                clientId: clientId,
                connId: connId,
                data: client,
            })
            changeConns(conns)

            //data
            let data = req.payload

            //execFunction
            execFunction(data)
                .then(function(r) {
                    pm.resolve(r)
                })
                .catch(function(r) {
                    pm.reject(r)
                })
                .finally(function() {

                    //remove
                    conns = conns.filter(function(c) {
                        return c.connId !== connId
                    })
                    changeConns(conns)

                })

            return pm
        },
    }


    async function startServer() {

        //server
        let server = Hapi.server({
            port: port,
            //host: 'localhost',
            routes: {
                cors: true
            },
        })

        //register inert
        //await server.register(Inert)

        //route api
        server.route(api)

        //add routes
        each(routes, function(v) {
            server.route(v)
        })

        //start
        await server.start()

        console.log(`Server running at: ${server.info.uri}`)

    }


    if (serverHapi) {
        serverHapi.route(api)
    }
    else {
        //startServer為非同步, 失敗(埠被占用、routes無效等)交report回報, 不成為unhandled rejection
        startServer().catch(function(err) {
            report('start', 'server start', err)
        })
    }


}


export default WComorHapiServer
