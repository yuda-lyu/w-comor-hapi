# w-comor-hapi
A http communicator in nodejs and browser. Mapping functions from nodejs to other end points, like a simple RPC.

![language](https://img.shields.io/badge/language-JavaScript-orange.svg) 
[![npm version](http://img.shields.io/npm/v/w-comor-hapi.svg?style=flat)](https://npmjs.org/package/w-comor-hapi) 
[![license](https://img.shields.io/npm/l/w-comor-hapi.svg?style=flat)](https://npmjs.org/package/w-comor-hapi) 
[![npm download](https://img.shields.io/npm/dt/w-comor-hapi.svg)](https://npmjs.org/package/w-comor-hapi) 
[![npm download](https://img.shields.io/npm/dm/w-comor-hapi.svg)](https://npmjs.org/package/w-comor-hapi) 
[![jsdelivr download](https://img.shields.io/jsdelivr/npm/hm/w-comor-hapi.svg)](https://www.jsdelivr.com/package/npm/w-comor-hapi)

## 定位
以HTTP溝通前後端並映射函數之RPC套件

## 何時用 / 不適用
- 適用:瀏覽器或Node.js使用端要像呼叫本地函數一樣呼叫Node.js伺服端函數(依函數名稱建立呼叫物件,輸入為單一物件,各函數回傳Promise);每次呼叫為一次HTTP POST,不需長連線
- 適用:以`opt.authenticate`驗證token,並以`opt.filterFuncs`依token限制可呼叫之函數(驗證不通過、無此函數或該token不可用時,呼叫以`err.code`為`W_COMOR_REMOTE_ERROR`之`Error`reject)
- 適用:函數須知道呼叫者是誰:以`opt.getUserIdByToken`由token取得使用者識別碼,函數以第2引數`{ userId }`收到.本項只回答「是誰」,能動哪些資料仍由各函數自行判定
- 適用:已有hapi伺服器時,以`opt.serverHapi`把呼叫路由掛入該伺服器
- 不適用:由本套件判定能動哪些資料.`opt.filterFuncs`限制的是[能呼叫哪些函數],不是[能動哪些資料];`input`內自報之身分不可當成授權依據
- 不適用:單次執行逾5分鐘之函數(呼叫路由之socket逾時固定為5分鐘)
- 不適用:大檔切片上傳與串流下載,請用`w-conver-hapi`.輸入與回傳皆以JSON傳輸(見〈輸入與結果之傳輸〉):`Buffer`與`Uint8Array`依JSON規則轉換,`File`與`Blob`不能放在`input`內;單次請求本體預設上限為100 MB
- 不適用:伺服端主動推播,請用`w-conver-ws`、`w-conver-socketio`或`w-serv-broadcast`
- 不適用:前後端資料表同步,請用`w-serv-webdata`或`w-serv-hapi`

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WComorHapiClient | opt, [opt.url], [opt.token], [opt.error], [opt.reconn], [opt.debug], [opt.funLog] | 建立http API使用者(Node.js與Browser)端物件 |
| WComorHapiServer | opt, [opt.serverHapi], [opt.port], [opt.host], [opt.apiName], [opt.authenticate], [opt.getUserIdByToken], [opt.checkTimeoutMs], [opt.filterFuncs], [opt.onClientChange], [opt.funcs], [opt.routes], [opt.maxMessageBytes], [opt.maxNodes], [opt.debug], [opt.logDetail], [opt.funLog] | 建立http API伺服器 |

<!-- wpt:api:end -->

## Parts
`w-comor-hapi` includes 2 parts: 
* `w-comor-hapi-server`: for nodejs server
* `w-comor-hapi-client`: for nodejs or browser client

## Installation

### Using npm(ES6 module):
```alias
npm i w-comor-hapi
```

#### Example for `w-comor-hapi-server`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-hapi/blob/master/srv.mjs)]
```alias
import WComorHapiServer from 'w-comor-hapi/dist/w-comor-hapi-server.umd.js'

function random(min, max) {
    return Math.floor(Math.random() * max) + min
}

let opt = {
    port: 8080,
    apiName: 'api',
    authenticate: async (token) => {
        //only true passes; anything else is refused
        return ['token-of-user', 'token-of-admin'].includes(token)
    },
    filterFuncs: async (token, funcs) => {
        //list the functions each user may call; anything not listed stays closed, including functions added later
        let allow = ['group.plus', 'group.div', 'add', 'minu']
        if (token === 'token-of-admin') {
            allow = [...allow, 'reset']
        }
        return funcs.filter((v) => allow.includes(v))
    },
    onClientChange: function(clients, opt) {
        console.log(`Server[port:${opt.port}] now clients: ${clients.length}`)
    },
    funcs: {
        'group.plus': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 * p2)
                }, random(100, 3000))
            })
        },
        'group.div': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 / p2)
                }, random(100, 3000))
            })
        },
        'add': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 + p2)
                }, random(100, 3000))
            })
        },
        'reset': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 + p2)
                }, random(100, 3000))
            })
        },
        'minu': function({ p1, p2 }) {
            return new Promise(function(resolve, reject) {
                setTimeout(function() {
                    resolve(p1 - p2)
                }, random(100, 3000))
            })
        },
    },
    routes: [
        {
            method: 'GET',
            path: '/code',
            gate: 'public', //anyone can use it; write 'login' to require the same verification as the api
            handler: function (req, res) {
                //console.log(req)
                return 'get code query: ' + JSON.stringify(req.query)
                //http://localhost:8080/code?a=1&bb=23.45
                // => get code query: {"a":"1","bb":"23.45"}
            }
        },
    ],
}

new WComorHapiServer(opt)
    .then(function(srv) {
        console.log(`Server[port:${srv.port}] is ready`)
        //call srv.close() to stop the server
    })
    .catch(function(err) {
        console.log('server: can not start', err)
    })
```

#### Example for `w-comor-hapi-client`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-hapi/blob/master/scla.mjs)]
```alias
import WComorHapiClient from 'w-comor-hapi/dist/w-comor-hapi-client.umd.js'

//opt
let opt = {
    url: 'http://localhost:8080/api',
    token: 'token-of-user',
    error: function(err) {
        console.log('client nodejs: error:', err)
    },
    reconn: function() {
        console.log('client nodejs: reconn')
    },
}

//WComorHapiClient, keep the returned promise if you want to call client.close() later
let client = new WComorHapiClient(opt)
client
    .then(function(wo) {
        console.log('client nodejs: funcs: ', wo)
        
        function core(ps) {
            wo.group.plus(ps)
                .then(function(r) {
                    console.log('client nodejs: plus(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: plus: catch: ', err)
                })
            wo.group.div(ps)
                .then(function(r) {
                    console.log('client nodejs: div(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: div: catch: ', err)
                })
            wo.add(ps)
                .then(function(r) {
                    console.log('client nodejs: add(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: add: catch: ', err)
                })
            wo.minu(ps)
                .then(function(r) {
                    console.log('client nodejs: minu(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client nodejs: minu: catch: ', err)
                })
        }

        let i = 100
        setInterval(function() {
            i += 1
            core({
                p1: i,
                p2: 10,
            })
        }, 1000)

    })
    .catch(function(err) {
        console.log('client nodejs: catch: ', err)
    })
```

### In a browser(UMD module):

Add script for axios (1.5.0 or later).
```alias
<script src="https://cdn.jsdelivr.net/npm/axios/dist/axios.min.js"></script>
```

Add script for w-comor-hapi-client.
```alias
<script src="https://yuda-lyu.github.io/w-comor-hapi/dist/w-comor-hapi-client.umd.js"></script>
```

#### Example for `w-comor-hapi-client`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-hapi/blob/master/web.html)]
```alias
//opt
let opt = {
    url: 'http://localhost:8080/api',
    token: 'token-of-user',
    error: function(err) {
        console.log('client web: error:', err)
    },
    reconn: function() {
        console.log('client web: reconn')
    },
}

//WComorHapiClient, keep the returned promise if you want to call client.close() later
let WComorHapiClient = window['w-comor-hapi-client']
let client = new WComorHapiClient(opt)
client
    .then(function(wo) {
        console.log('client web: funcs: ', wo)
        
        function core(ps) {
            wo.group.plus(ps)
                .then(function(r) {
                    console.log('client web: plus(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client web: plus: catch: ', err)
                })
            wo.group.div(ps)
                .then(function(r) {
                    console.log('client web: div(' + JSON.stringify(ps) + ')=' + r)
                })
                .catch(function(err) {
                    console.log('client web: div: catch: ', err)
                })
            wo.add(ps)
                .then(function(r) {
                    console.log('client web: add('+JSON.stringify(ps)+')='+r)
                })
                .catch(function(err) {
                    console.log('client web: add: catch: ', err)
                })
            wo.minu(ps)
                .then(function(r) {
                    console.log('client web: minu('+JSON.stringify(ps)+')='+r)
                })
                .catch(function(err) {
                    console.log('client web: minu: catch: ', err)
                })
        }

        let i = 100
        setInterval(function() {
            i += 1
            core({
                p1: i,
                p2: 10,
            })
        }, 1000)

    })
    .catch(function(err) {
        console.log('client web: catch: ', err)
    })
```

## 用法

伺服端與Node.js使用端寫在同一支程式(由`srv.mjs`與`scla.mjs`精簡而成),存成`.mjs`執行:

```alias
import WComorHapiServer from 'w-comor-hapi/dist/w-comor-hapi-server.umd.js'
import WComorHapiClient from 'w-comor-hapi/dist/w-comor-hapi-client.umd.js'

//伺服端, 開始監聽後resolve, 選項無效或無法啟動時reject; 只供本機使用故設host
let srv = await new WComorHapiServer({
    port: 8080,
    host: '127.0.0.1',
    apiName: 'api',
    authenticate: async (token) => token === 'token-of-user', //只有true才通過
    funcs: {
        add: async ({ p1, p2 }) => p1 + p2,
    },
})

//使用端, 取得函數名單失敗時每秒重試, 保留所回傳之Promise以便呼叫close
let client = new WComorHapiClient({ url: 'http://127.0.0.1:8080/api', token: 'token-of-user' })
let wo = await client
let r = await wo.add({ p1: 1, p2: 2 })
console.log(r)
// => 3

//關閉
await client.close()
await srv.close()
```

### 驗證與可用函數
- `opt.authenticate`之結果恰為`true`才通過(直接回傳或Promise皆可),其他任何值皆不通過.要表達不通過請回`false`;拋錯、reject、逾時或結果不是布林,代表檢查本身失敗,同樣不通過並會留紀錄
- 驗證在讀取請求本體之前完成,不通過者回HTTP 401
- 未給`opt.authenticate`時任何能連線者皆可使用,啟動時會輸出一次提示
- `opt.filterFuncs`請逐一列出可用之函數名稱(白名單),使日後新增之函數預設不開放;每次請求皆會執行
- `opt.getUserIdByToken`傳入`(token)`,回傳非空字串或其Promise;每次呼叫於`opt.authenticate`與`opt.filterFuncs`通過之後執行一次,不快取.取得者函數以第2引數`{ userId }`收到;結果為其他值、拋錯、拒絕或逾時者,函數不執行,該次呼叫以`can not identify user`失敗.未給者函數只收到`input`.本項只回答「是誰」,能動哪些資料仍由各函數自行判定
- 三者各別以`opt.checkTimeoutMs`(預設10秒)限時.時限對同步函數無效(執行中無法中斷),其結果不論耗時多久皆採用;非同步者逾時後仍在背景跑完,其結果捨棄

### 伺服端
- 建構子回傳Promise,須`await`或以`.catch`處理:選項無效或啟動失敗(如埠被占用)時reject,未處理者會使Node.js行程結束;啟動失敗不另交`opt.funLog`,惟未給`opt.authenticate`或`opt.funcs`含`getFuncs`之提示可能已先輸出
- 未給`opt.host`時綁定全部網路介面,只供本機使用者應設`'127.0.0.1'`;`opt.port`為`0`時由系統配發,實際之埠取自所回傳之`port`;使用`opt.serverHapi`時不使用此二者,所回傳之`port`為`null`,`opt.onClientChange`所收之`opt.port`為所給之設定值
- `opt.routes`之每條路由皆須寫`gate`:`'public'`為任何人可用,`'login'`為須通過與api相同之驗證.須特定權限者由該路由之處理函數自行判斷
- 應用端交出之串流開啟或關閉失敗時,服務照常;請求本體之後還有不合語法之內容者,回HTTP 400而服務照常
- `opt.funcs`須為一般物件,其餘(如類別實例、陣列)視為未給;無法讀取者(存取器拋錯、已撤銷之`Proxy`)拒絕啟動
- 函數名單與各函數於建立伺服端時取一次,其後增加、刪除或改寫`opt.funcs`之成員者,不影響已建立之伺服端;要更換請關閉後重新建立
- `opt.debug: true`時(使用端亦同),給了而無效因而改用預設之選項,每個行程對同一選項各警告一次;`debug`、`funLog`、`logDetail`三者本身無效者除外
- 給了`opt.serverHapi`時不使用`opt.routes`,自訂路由及其驗證由該伺服器自理;`close()`不會停止該伺服器,只使本套件之路由一律回HTTP 503;該路由仍留在該伺服器上,同一伺服器要再掛入本套件者須換`opt.apiName`
- 請求目標不含路徑者(如`scheme://host`)一律回HTTP 400;給了`opt.serverHapi`時亦於該伺服器註冊此項檢查,不影響其他請求
- 該伺服器以`routes.ext`設之全路由擴充對本套件之路由照常生效:`onPreAuth`先於本套件之驗證執行,`onPreResponse`於錯誤轉為本套件之回覆形狀之後執行.以`server.rules`給之`ext.onPreAuth`、`ext.onPreResponse`對本套件之路由不生效,把關請改用`routes.ext`或`server.ext`.該伺服器之`routes.payload`設`output: 'stream'`或`output: 'file'`者,本套件不可用
- 本套件之路由只收下並解壓請求本體,於處理時才解析:該伺服器之擴充(`onPostAuth`起)與`routes.validate.payload`於此路由所見之`req.payload`為`Buffer`
- 函數名稱以路徑解讀(同`lodash`之`toPath`):`a.b`與`a["b"]`指同一處,使用端只提供其一;各層皆為一般物件,`a.0`之`a`亦不是陣列
- 一個函數名稱可為另一名稱之前段(如`user`與`user.group`),使用端兩者皆可呼叫,與名單之次序無關.使用端無法提供之名稱會略過,其餘照常可用:下層名稱與函數本身之屬性同名者(如有`user`時之`user.name`、`user.length`),以及任一段為`__proto__`、`constructor`或`prototype`者(整個略過,不留下空的上層)
- `getFuncs`為保留名稱(使用端以此取得函數名單):`opt.funcs`內有此名稱之函數時不列入名單,啟動時提示一次,其餘函數照常
- 函數名稱勿取為`then`或`toJSON`(含`["then"]`等同一路徑之寫法),使用端略過這兩個名稱而無法呼叫:使用端之操作物件由Promise交出,含名為`then`之函數者會被當成Promise;含名為`toJSON`之函數者,以`JSON.stringify`處理該物件即送出一次呼叫.`then.x`、`a.then`、`a.toJSON`可用
- 單次請求本體之上限為`opt.maxMessageBytes`(預設100 MB,對解壓後計算),超過者回HTTP 413.只適用於本套件之api路由,`opt.routes`之各路由由其`options.payload`設定(未設者為hapi之預設,本體上限1 MB)
- 單次請求本體之元素數上限為`opt.maxNodes`(預設5000000),元素數為字串以外之`{`、`[`、`,`之個數(呼叫本身占3個):超過者不解析、不執行,該次呼叫以`too many elements in message`失敗,其他呼叫不受影響.只適用於本套件之api路由
- `opt.onClientChange`只計本套件之api路由上處理中之請求:帶`clientId`者(本套件之使用端皆帶)同一`clientId`計為一筆,沒有者每個請求各計一筆,以`connId`區分.連線中斷者即移除並通知,不等其函數完成;該函數照常執行到完成,結果不送出

### 輸入與結果之傳輸
- 輸入與結果皆依`JSON.stringify`之規則以JSON傳輸,下列之值於收到時與給出時不同:

| 給出之值 | 收到之值 |
| --- | --- |
| 物件內為`undefined`、函數、類別或`Symbol`之成員 | 沒有該鍵 |
| 陣列內之`undefined`、函數、類別或`Symbol` | `null` |
| `NaN`、`Infinity`、`-Infinity` | `null` |
| `-0` | `0` |
| `Date` | ISO 8601格式之字串;無效之日期為`null` |
| `Map`、`Set`、`RegExp`、`Error` | `{}`(內容與錯誤訊息皆不傳,請先轉為一般物件、陣列或字串) |
| 有`toJSON`之物件 | 其`toJSON`之回傳值 |

- 只有整個值無法表示者該次呼叫才失敗:值本身為函數、類別、`Symbol`或其`toJSON`回傳`undefined`,或任何一層有`BigInt`、循環參照、拋錯之`toJSON`
- 輸入無法傳輸者不送出,該次呼叫以`W_COMOR_INVALID_INPUT`reject;結果無法傳輸者以`W_COMOR_REMOTE_ERROR`reject,訊息為`can not serialize output`
- 輸入內名為`__proto__`之鍵(如以`JSON.parse`取得之物件)為一般之自有鍵,不影響該物件之原型
- 輸入為`undefined`與未給者以`null`傳輸;函數回傳`undefined`者,呼叫resolve為`undefined`
- 自寫伺服端者:回覆為JSON物件,其`output`為結果,沒有正常完成者另帶`reject: true`,其`output`為`{ err: 文字 }`;兩者皆無者該次呼叫以`undefined`成功;對函數名稱`getFuncs`之回覆,其`output`須為`{ sys: 'sys', funcs: 名稱陣列 }`

### 使用端呼叫失敗之四種代碼
函數沒有正常完成者一律以`Error`reject,請以`try/catch`或`.catch`處理,依`err.code`分辨;伺服端函數自己回傳`{ err }`者屬正常結果而resolve.

| `err.code` | 何時 | `err.message` |
| --- | --- | --- |
| `W_COMOR_INVALID_INPUT` | 輸入無法傳輸,未送出 | `can not serialize input` |
| `W_COMOR_DISCONNECTED` | 沒有收到回覆:連不上、連線中斷或逾時 | `connection is closed before getting the reply` |
| `W_COMOR_CLOSED` | 使用端已呼叫`close()` | `client is closed`起首之固定詞彙 |
| `W_COMOR_REMOTE_ERROR` | 伺服端有回覆而沒有正常完成:驗證不通過、找不到函數或該token不可用、取得可用函數失敗、取不到呼叫者、元素數或本體過大、函數拋錯或reject、回傳值無法傳輸等 | 伺服端所給之文字,如`can not authenticate token`、`can not find function`;沒有者(如反向代理所回之HTML)為`unknown error` |

伺服端函數之錯誤名稱與代碼,有給者分別為`err.remoteName`與`err.remoteCode`.

取得函數名單失敗(含連線失敗)時每秒重試,沒有不再重試之情形,故建構所回傳之Promise不落定,至取得名單才完成;每次嘗試以同樣形式之`Error`呼叫`opt.error`一次,回覆之形狀不符者為`W_COMOR_REMOTE_ERROR`與`unknown error`.失敗之原因只經`opt.error`通知.沒有可用之`opt.error`(未給或非函數)者,於`opt.debug: true`時警告一次(每個行程一次,不含原因);未給`opt.error`又未開`opt.debug`者看不出原因.

`opt.token`、`opt.url`無效者不重試,該Promise以`Error`reject;`opt.url`無效指不是非空字串、去頭尾空白後仍含空白、控制字元或格式字元(如零寬空格;須以百分比編碼)、帶使用者名稱或密碼、無法剖析(瀏覽器內之相對網址以頁面網址為基底,Node.js內則無法剖析),或協定不是http、https.無法剖析與協定不符者於首次連線時判定;全域`axios`之請求攔截器先拋錯者不判定網址,照一般之連線失敗重試.

`opt.error`、`opt.reconn`拋錯者,不影響重試與其後之呼叫;該錯誤於下一輪事件迴圈原樣拋出,成為未捕捉之例外,Node.js預設會因此結束行程.要使行程續行,請於回呼內自行攔下,或以`process.on('uncaughtException')`處理.

### 關閉使用端
建構所回傳之Promise帶有`close()`,呼叫後停止重試並中止進行中之呼叫,不再呼叫`opt.error`與`opt.reconn`;重複呼叫(含於回呼內呼叫者)回同一個Promise.`.then()`回傳的是新的Promise,不帶`close()`,故須保留原Promise(見上例之`client`).

### 部署時須留意
- token放在標頭`Authorization`:編碼後過長(約16 KB)者無法送出;外部hapi伺服器自訂允許之CORS標頭清單者須含`Authorization`;反向代理以`Authorization`作自己之驗證者會衝突
- 使用端以全域`axios`送出:設有回應攔截器者會收到驗證不通過之HTTP 401,攔截器須把原錯誤交回(`return Promise.reject(error)`)
- 標頭`Authorization`與請求本體一律為本套件所給者,請求攔截器與`axios.defaults.auth`不能改變之.攔截器所加之其他標頭照常送出,加入本體之欄位會被捨棄;攔截器自行指定`config.adapter`者照用該adapter,其所收到之標頭與本體亦為本套件所給者;攔截器所見之`config.data`為JSON字串,不可當成物件改寫.例外:攔截器或`axios.defaults.baseURL`所給之網址帶使用者名稱或密碼者,`axios`會改送Basic認證,請勿如此設定
- 回覆一律以JSON解讀,不受`axios.defaults.responseType`影響;`axios.defaults.transformResponse`與回應攔截器照常作用,改變回覆形狀(`{ output, reject }`)者會使本套件取不到函數名單
- 瀏覽器內自行載入之`axios`須為1.5.0以上
- 較大之請求被拒絕時,請求端可能只看到連線中斷,使用端得到`W_COMOR_DISCONNECTED`

## Upgrade notes: errors with a code, who is calling, and the number of elements (after 1.1.80)

### Breaking changes

| Item | Now | What to do |
| --- | --- | --- |
| The value that a failed call rejects with, and the value given to `opt.error` (client) | Always an `Error` with a `code`, the same as in the other `w-comor-*` packages: `W_COMOR_REMOTE_ERROR` (the server answered with a failure; `err.message` is its text, such as `can not authenticate token`, and `err.remoteName` and `err.remoteCode` are the name and the code of an error of the function), `W_COMOR_DISCONNECTED` (there was no reply), `W_COMOR_INVALID_INPUT` and `W_COMOR_CLOSED` | Read `err.message` where you read `err.err`, `err.remoteName` and `err.remoteCode` where you read `err.name` and `err.code`, and test `err.code === 'W_COMOR_DISCONNECTED'` where you compared with `'can not connection'` |
| A request body that is not a JSON object (server) | HTTP 400 with `{ err: 'invalid request: must be a JSON object' }`, also for text that can not be parsed | Nothing for the client of this package |
| A key named `__proto__` in an input | An ordinary key of the input. It does not change the prototype of any object | Nothing |
| `req.payload` of the api route, as extensions and `routes.validate.payload` of the server given by `opt.serverHapi` see it | A `Buffer` with the decompressed body. The body is parsed when the request is handled | Parse it yourself if your extension reads it |
| `this` in a function of `opt.funcs` (server) | The object given as `opt.funcs` | Nothing, unless a function writes to `this` |
| A check that rejects with an error whose `code` is `'TIMEOUT'` (server) | Reported like any other failed check. `(timeout)` is used only when the check takes longer than `opt.checkTimeoutMs` | Nothing |
| `opt.serverHapi` whose `route` or `ext` can not be read (server) | The promise rejects with `invalid opt.serverHapi: must be a hapi server` | Pass a hapi server |
| The second argument of `opt.onClientChange` (server) | It has no `Symbol` keys of `opt` | Use string keys |
| A function whose name is an empty string (server) | Not in the function list | Give it a name |

### New

* `opt.getUserIdByToken` (server): `(token) => userId`. A function in `opt.funcs` then gets `{ userId }` as its second argument. It only tells who is calling; which data the user may use is still decided by each function. When no user is found the call rejects with `can not identify user` and the function does not run.
* `opt.maxNodes` (server): the largest number of elements in one request body, 5000000 by default, counted as the characters `{`, `[` and `,` outside strings. A call with more rejects with `too many elements in message`, and the other calls go on.
* A server given by `opt.serverHapi` may have `parse: false` in its `routes.payload`.

## Upgrade notes: the clients that are counted, names and addresses (after 1.1.79)

### Breaking changes

| Item | Now | What to do |
| --- | --- | --- |
| `clients` of `opt.onClientChange` (server) | Running requests with the same `clientId` are one entry. Running requests without a `clientId` are one entry each, and `connId` tells them apart. When the connection of a request is gone, its entry is removed and `opt.onClientChange` is called at once; the function still runs to its end | Nothing for the client of this package, which always sends a `clientId`. Hand-written clients: send the same `clientId` with every request to be counted as one |
| A function named `toJSON` (client) | The name is skipped, like `then`, and the other functions can be used. `a.toJSON` can be used | Give the function another name |
| `opt.url` with a format character inside it, such as a zero width space (client) | The promise rejects with `Error('invalid opt.url: can not create a connection')` and nothing is sent, also for a relative url | Remove it, or percent-encode it |

## Upgrade notes: a warning when the function list can not be obtained (after 1.1.76)

There are no breaking changes.

### New

* A warning when the function list can not be obtained and there is no usable `opt.error` (client): with `opt.debug: true` one fixed line is printed (`opt.funLog` or `console.warn`), once for each process. It does not contain the reason; give `opt.error` to get it. Without `opt.error` and without `opt.debug` nothing shows the reason, as before.

## Upgrade notes: authentication before the body, one reply shape and closing (after 1.1.75)

**Upgrade the server and every client at the same time.** The token now travels in a header and the replies have a new shape. When `opt.authenticate` is set, an older client can not talk to this server and this client can not talk to an older server. Without `opt.authenticate` a mixed pair seems to work, but a refused call that this client sends to an older server still resolves `{ err }` instead of rejecting.

### Breaking changes

| Item | Before | Now | What to do |
| --- | --- | --- | --- |
| A refused call (the token is not accepted, or the function does not exist or is not allowed for the token) | The call **resolved** `{ err }` | The call **rejects** with `{ err }`. The texts are unchanged: `can not authenticate token` and `can not find function` | Replace `let r = await wo.f(input); if (r.err) { ... }` with `try { ... } catch (err) { ... }` or `.catch` |
| HTTP status of a token that is not accepted | 200 | 401 with `WWW-Authenticate: Bearer`. Other failures of a call stay 200 with `reject: true` | A response interceptor on the global `axios` now sees this 401: hand the original error back (`return Promise.reject(error)`), otherwise the call only gets `'can not connection'`. A reverse proxy that rewrites the body of a 401 changes the value the call rejects with. If you post without `w-comor-hapi-client`, test `reject === true` |
| Where the token is sent | `token` in the request body | Header `Authorization: Bearer <encodeURIComponent(token)>`. `token` in the body is ignored, and a request without the header has the token `''` | If you post by yourself, send the header. If an external hapi server lists its own CORS headers, add `Authorization`. A reverse proxy that uses `Authorization` for its own check conflicts with it. A token longer than about 16 KB after encoding can not be sent |
| When the token is checked (server) | After the whole body was read and parsed | Before the body is read. The client of a large refused request may only see a closed connection (`'can not connection'`) | None |
| Result of `opt.authenticate` (server) | Any truthy value passed, for example a user object, `1` or `'false'` | Only `true` passes. Return `false` to refuse. Any other value, a throw, a rejection or no result within `opt.checkTimeoutMs` (new, default 10000 ms) is refused too, and is reported as a failed check | Return `true` instead of a user object |
| No `opt.authenticate` (server) | Silent | Still lets everyone in, and prints one notice when the server is created | Set `opt.authenticate` |
| Failure of `opt.filterFuncs` (server) | A throw or a rejection was sent to the caller as `{ err, name, code }`; a result that was not an array meant "no function"; a result that never came left the request pending | The call rejects with `{ err: 'can not filter functions' }`, and the reason is reported on the server only. The time limit is `opt.checkTimeoutMs`; it has no effect on a synchronous function, whose result is used however long it took, and the late result of an asynchronous one is dropped | Return an array of names |
| A call of a function that does not exist (server) | Answered without calling `opt.filterFuncs` | `opt.filterFuncs` runs first, as for every other call | None |
| Reply body (server) | `text/html`, holding the fields of the request (including `token`) plus `output` | `application/json; charset=utf-8`, holding only `output` and, for a failure, `reject: true` | Do not read other fields from the reply |
| Body of an HTTP error made by the server (400, 408, 413, 415, 500) | The hapi form `{ statusCode, error, message }` | `{ output: { err }, reject: true }` with a fixed text: `bad request`, `request timeout`, `payload too large`, `unsupported media type`, `internal server error`. With `opt.serverHapi`, an `onPreResponse` in the `routes.ext` of that server sees this reply, not the error of hapi, and that server no longer emits a `request` event of the channel `error` for a 5xx of this route | Read `output.err`. If you watch errors with `server.events`, take the errors of this route from `opt.funLog` (`reason: 'execFunction'`) |
| Request body (server) | JSON, form, multipart, text and binary, up to 1000 MB | Only `application/json` (others get 415), up to `opt.maxMessageBytes` (new, default 104857600 = 100 MB, counted after decompression; larger ones get 413). JSON that is not an object gets `{ err: 'invalid request: must be a JSON object' }` | Set `opt.maxMessageBytes` if you send more |
| `opt.routes` (server) | Every route was open to everyone | Each route must say who can use it: `gate: 'public'` for everyone, `gate: 'login'` for the same check as the api. A missing or unknown `gate` stops the start: `invalid opt.routes[0].gate: must be 'public' or 'login' (GET /code)`. A `'login'` route must give its `options` as a plain object (not a function, or leave them out) and can not use `ext.onPreAuth` or the old key `config` | Start the server once: the error lists every route that has no valid `gate`. Then add `gate` to each one |
| `new WComorHapiServer(opt)` | Returned no handle; an invalid option threw; a failure to start was only reported through `funLog` with `reason: 'start'` | Returns a promise. It resolves `{ port, close }` when the server listens (`port` is `null` with `opt.serverHapi`), and rejects for an invalid option or a failed start (the original error with its `code`, for example `EADDRINUSE`). `reason: 'start'` no longer exists | Use `await` or `.catch`; an unhandled rejection ends a Node.js process. Call `close()` to stop. With `opt.serverHapi`, `close()` does not stop that server; the routes of this package then answer 503 |
| `opt.port` and `opt.host` (server) | `port` was 1 to 65535; there was no `host` | `port` is 0 to 65535, where `0` lets the system choose (read `port` of the result); the text is `invalid opt.port: must be an integer from 0 to 65535`. `host` is new; without it the server still listens on all interfaces. An invalid `host` rejects | Set `host: '127.0.0.1'` for local use only |
| `opt.onClientChange(clients, opt)` (server) | `clients` was the internal array and included requests that were refused; `headers` held everything | Only requests that passed the check and hold a JSON object are counted. `clients` is a copy, a `clientId` that is not a string is `''`, `headers` has no `authorization`, `info` is a plain copy of the request info (`remoteAddress` and so on) without the request object of hapi, and `opt.port` is the port really used (with `opt.serverHapi`, the value that was given) | Do not read the token from `headers` or `info` |
| `opt.funLog` (server) | `(msg, { fn, reason })` for a failure, and `msg` held the error type and code | `(label, { fn, reason, errType, errCode }, err)`. `label` is a fixed text such as `[w-comor-hapi WComorHapiServer] authenticate (timeout) failed`; `reason` is `'noAuthenticate'`, `'reservedName'`, `'authenticate'`, `'filterFuncs'`, `'onClientChange'` or `'execFunction'`; `errCode` is there only for a known code (a system code, or `TIMEOUT` for a check that took too long). The first two arguments never hold the error message; `err` does, with credentials masked. Without `funLog`, `console.warn` gets the first two, or the masked error as the second when `opt.logDetail` (new) is `true`. Warnings about invalid keys keep `(msg, { fn, reason, key })` | Match on `reason`, and do not send the third argument to a public place |
| `opt.funcs` that can not be read (a getter that throws, a revoked `Proxy`), and an unusable `opt.serverHapi` (server) | The original error, or no function at all; `invalid opt.serverHapi: must be a hapi server object` | `invalid opt.funcs: must be a readable object`; `invalid opt.serverHapi: must be a hapi server` | Match the new text if your code compared it |
| `mode` in the input (client) | `mode: 'upload file'` and `mode: 'download file'` changed how the request was sent, and did not work | Removed. `mode` is an ordinary field of the input | Use `w-conver-hapi` to transfer files |
| `opt.url` (client) | An invalid value took the default url, so the token was sent there; a url that could not be used was retried forever | An invalid value rejects with `Error('invalid opt.url: must be a non-empty string')`. A url with a user name or a password rejects with `Error('invalid opt.url: must not contain a username or password')`, because they would replace the token. A url that can not be parsed (for example a relative url in Node.js; in a browser it is resolved against the page), or whose protocol is not http or https, rejects with `Error('invalid opt.url: can not create a connection')` at the first failed attempt and is not retried. Every other failure is reported to `opt.error` and retried. `undefined` and `null` still mean the default | Pass a valid url and handle the rejection |
| Request interceptors on the global `axios`, and `axios.defaults.auth` (client) | Could change the body that was sent, which also held the token | Can not change `Authorization` or the body. Other headers that an interceptor adds are still sent; fields that it adds to the body are dropped. `config.data` is a JSON string | Put extra values into the input of the call, or into a header of another name. Do not give a url with a user name or a password in an interceptor or in `axios.defaults.baseURL`: `axios` then sends them instead of the token |
| `axios` loaded by the page (client in a browser) | Older versions worked too | Must be 1.5.0 or later (`axios.getAdapter` is used) | Update the script of `axios` |
| Value given to `opt.error` (client) | `'no funcs'` for every reply without a function list | The `output` of the server, for example `{ err: 'can not authenticate token' }`; `'can not connection'` when the connection fails; `'no funcs'` only when the reply has the wrong shape. It is called exactly once per attempt. An `opt.error` or `opt.reconn` that throws does not stop the retry; the error surfaces as an uncaught exception, which ends a Node.js process by default | Read `err.err` when the value is an object, and catch errors inside your callbacks |
| A function name that is the front part of another one (client), such as `user` and `user.group` | Depended on the order of the list: with `user.group` before `user`, the later name replaced the earlier one | Both can be called, in any order of the list | None |
| A function name that can not be added (client), such as `user.name` next to `user` (a function already has its own `name`) | With `user` before `user.name`, getting the list failed and was retried forever; in the other order the later name replaced the earlier one | That name is skipped, and the others work | Give the function another name |
| A function named `then`, or another spelling of it such as `["then"]` (client) | The promise returned by the constructor never settled, and the function ran without being called | That name is skipped, and the others work, `then.x` and `a.then` included | Give the function another name |
| A function name with brackets (client), such as `a["b"]` | Read as a path only when the brackets were a pair. Of two names for one place, such as `a.b` and `a["b"]`, the later one in the list was used | Always read as a path, by the rules of `toPath` of `lodash`: a bracket that is not part of a pair only separates the parts, so `a[` is offered as `a`. Of two names for one place the shorter one is used, in any order of the list | Do not use brackets in a name |
| A function name with a number as one part (client), such as `a.0` | `a` was an array, unless another name below it was added first | `a` is a plain object. The call `wo.a[0](input)` stays the same, and `a.length` can be a name too | Use `Object.keys(wo.a)` instead of the length or the methods of an array |
| An entry of the function list that is not a non-empty string (client; only from a server you wrote yourself) | Getting the list failed and was retried forever, or a function with an odd name was added | Skipped, and the others work | Send only names |
| A key of `opt` that this package does not know, with `opt.debug: true` (server and client) | Ignored without a word | Still ignored, with a warning such as `[w-comor-hapi WComorHapiServer] invalid opt.hosts: unknown option, ignored` | Fix the name of the key, or remove it |
| Value a call rejects with for an HTTP error (client) | The body of the reply | The `output` of the reply when it has one, otherwise the body; `'can not connection'` when there is no body | None |
| HTTP 2xx whose body is not a plain object (client), for example a web page from a proxy | The call resolved `undefined` | The call rejects with `'can not connection'` | None |
| An input that can not be turned into JSON (client) | The call rejected with `'can not connection'` | The call rejects with an `Error` whose `code` is `W_COMOR_INVALID_INPUT` and whose message is `can not serialize input`; nothing is sent | Pass a JSON value |
| An input that JSON can not carry at all (client): a function, a class, a `Symbol`, or an object whose `toJSON` returns `undefined` | The request was sent without the input, so the function ran and got `undefined` | The call rejects in the same way, and nothing is sent. `undefined` and a call without an input are still sent as `null` | Pass a value that JSON can carry |
| `opt.url` with white space or a control character inside it, such as a tab or a line break (client) | Accepted, with the tabs and line breaks removed | The promise rejects with `Error('invalid opt.url: can not create a connection')` and nothing is sent, also for a relative url. White space at both ends is removed | Percent-encode them (`%20`), and check that the address is read from your settings in one piece |
| A function named `getFuncs` in `opt.funcs` (server) | It was in the function list, but a call to it got the function list and the function never ran | It is not in the list, and one line is printed when the server starts (`opt.funLog` or `console.warn`, `reason` is `'reservedName'`). The other functions can be used | Rename the function |
| A function name with `__proto__`, `constructor` or `prototype` as one of its parts (client), such as `profile.prototype` | Could not be called, but left an empty `profile` | Skipped as a whole, without an empty `profile` | None |
| Stopping the client | Not possible | The promise returned by the constructor has `close()`: it stops the retry and aborts the running calls, which reject with `code` `W_COMOR_CLOSED`. The promise returned by `.then()` has no `close()` | Keep the original promise |

### The four forms of a failed call (client)

Up to 1.1.80 only. Later versions always reject with an `Error` that has a `code`, see the first upgrade notes above.

- The string `'can not connection'`: no connection, a broken connection, HTTP 2xx whose body is not a JSON object, or an HTTP error without a body. When the function list is requested, the value given to `opt.error` can also be the string `'no funcs'`.
- An object `{ err, name, code }`: the server answered that the function did not complete. `name` and `code` may be missing.
- The body of the reply: an HTTP error whose body is not from the server of this package, for example the HTML text of a reverse proxy.
- An `Error` with `code`: `W_COMOR_INVALID_INPUT` (nothing was sent) or `W_COMOR_CLOSED` (`close()` was called).

## Upgrade notes: error replies, unsendable output and client token (after 1.1.74)

### Breaking changes

| Item | Before | Now | What to do |
| --- | --- | --- | --- |
| A value thrown or rejected by a server function (also by `filterFuncs`; for `filterFuncs` this was changed again after 1.1.75, see the notes above) | Converted by the package's own code: a thrown function was sent to the caller as its source code, and a message holding a credential (for example a `mongodb://user:password@host` connection string) was sent as it was | Converted by wsemi `cvErr`: `{ err, name, code }`, where `name` and `code` exist only for an error. Credentials are masked (`mongodb://***@host`, and the value of a key named `password` is `'***'`); a function or a class is `'[Function]'`; `code` is kept only when it is a finite number or a non-empty string (an empty string, `NaN` and `Infinity` are dropped); an error from another realm (`vm`) is treated as an error and has `name`; no `stack` and no `cause` | Do not parse the source of a thrown function, or a secret, out of `err` |
| A thrown object that is not an error but has a string `message` (for example `{ message: 'm', code: 'E1' }`) | `err` was the JSON of the whole object | `err` is the message only. An instance of a class with string `name` and `message` is treated as an error (`name`, `code`) | Put what the caller needs into `message`, or throw an `Error` |
| A thrown object that is not an error and has no `message`, but has a `cause` | The JSON of the whole object (an `Error` as `cause` showed as `{}`) | The JSON of the object without its `cause`, for example `{"a":1}` for `{ a: 1, cause: 'why' }` | Put the text the caller needs into `message` |
| A thrown object nested deeper than 6 levels, holding the same object twice, or holding a `BigInt` | The whole JSON; `[object Object]` for a `BigInt` | The JSON cut to `'[Deep]'` beyond 6 levels, `'[Circular]'` for the second occurrence, the `BigInt` as a string | Do not rely on the full JSON of a thrown object |
| Text of other thrown values that changed | `[object Object]` or `unknown error` for a circular object; `null` for `NaN` and `Infinity`; `''` for `''`; a quoted JSON string for a `Date`; `{}` for a `Map`, `Set` or `RegExp`; the byte array for a `Buffer`; `[object Object]` for an object whose `toJSON` returns `undefined`; a non-string `name` or `message` of an error was turned into text; an object (not an error) whose `message` is empty, a number or a function was turned into its JSON | The JSON with `'[Circular]'`; `'NaN'` and `'Infinity'`; `'unknown error'`; the ISO text; `'[object Map]'`, `'[object Set]'` or the pattern (`/ab/g`); `'[Binary N bytes]'`; `'unknown error'`; an empty or non-string `name` is dropped and a non-string `message` is replaced by the name; an error whose `message` getter throws is `'[Getter/Setter]'`; for such an object `'unknown error'` (empty `message`), the text of the number, or `'[Function]'` | Match the new text if your code compared it. Plain `Error`s, strings, plain objects without a `message`, finite numbers, `undefined` and `null` are unchanged |
| A server function returns a value that can not be sent | A function, a `Symbol` or an object whose `toJSON` returns `undefined` produced an answer without `output`, so the call resolved `undefined`; a `BigInt`, a circular object or a throwing `toJSON` ended the request with HTTP 500 | HTTP 200 with `output: { err: 'can not serialize output' }` and `reject: true`; the call rejects with that `output`. A function that returns `undefined` is unchanged (no `output`, the call resolves `undefined`) | Return a JSON value |
| `opt.token` given but invalid (client) | A value that was not a non-empty string took the default `'*'`, so the client connected as another identity | The promise returned by the constructor rejects with `Error('invalid opt.token: must be a non-empty well-formed string')` (fixed text, the value is not echoed). No request is sent and no reconnect is started. A string holding a lone surrogate is invalid too. `undefined` and `null` still mean `'*'` | Pass a non-empty string, or leave it out, and handle the rejection with `.catch` |
| `opt` that is not a plain object (client) | An array, a number, a string, a `Map` and the like were treated as "nothing given": all defaults | The promise rejects with `Error('invalid opt: must be a readable object')`. `undefined` and `null` still mean "not given" | Pass a plain object |

## Upgrade notes: opt reading, port, calls and errors

`w-comor-hapi-server` and `w-comor-hapi-client` now read `opt` with wsemi `getOptReader` (own properties of a plain object, each key read once). `opt` is no longer deep-cloned or written back, so an external hapi server passed as `opt.serverHapi` keeps working, and the caller's `opt` is never modified.

Rows marked (*) were changed again after 1.1.75: read the notes above for the current behavior. In particular, the server now rejects the promise it returns where the rows below say that it throws.

### Breaking changes

| Item | Before | Now | What to do |
| --- | --- | --- | --- |
| `opt.serverHapi` (server) (*) | `cloneDeep(opt)` also cloned the hapi server, and `serverHapi.route(api)` threw `Cannot read private member #topo`, so an external hapi server could not be used | The reference is kept and the api route is added to it. A truthy `serverHapi` without a `route` function throws `invalid opt.serverHapi: must be a hapi server object` (a falsy value still means "start my own server") | Pass the hapi server object as is |
| `opt.port` (server) (*) | Any truthy value was passed to hapi (`'abc'`, `Infinity`, `70000`), and a falsy value (`0`, `''`, `false`) became `8080` | Not given (`undefined`, `null`) is `8080`. Given but not an integer from 1 to 65535 throws (a string that holds an integer, such as `'8083'`, `' 8083 '` or `'8084.0'`, is accepted and converted to a number) `invalid opt.port: must be an integer from 1 to 65535`. This also applies when `serverHapi` is given | Fix an invalid `port`, or remove it to use `8080` |
| `opt` itself (server) (*) | Any value was cloned | `undefined` and `null` mean "not given"; an array, a function, a class instance or another non-plain object throws `invalid opt: must be a readable object` | Pass a plain object |
| `opt.apiName`, `opt.routes`, `opt.funcs` (server) (*) | Truthy non-string `apiName` was used as it was, `routes` that was not an array was iterated, `funcs` that was not a plain object was read with `keys()` (a string gave the names `'0'`, `'1'`, ...), and non-function members were listed | Invalid values (non-empty string for `apiName`, array for `routes`, plain object for `funcs`) take the defaults (`'api'`, `[]`, `{}`), and only function members of `funcs` are exposed. Set `opt.debug: true` (optionally with `opt.funLog`) to get a warning for each invalid key | Check the value types |
| `opt.filterFuncs` (server) (*) | The result of the last `getFuncs` replaced the function list of the whole server, so other tokens saw a changed list, and a call was never checked against the list of its own token | The list is computed per token on every `getFuncs` and on every call of a function that exists in `opt.funcs`: `filterFuncs(token, copyOfAllNames)` is called for each of those requests (a request whose function name is not in `opt.funcs` is answered `can not find function` without calling it), and a function is called only if the token's list contains it. A result that is not an array means no function; names that are not real functions are dropped | Keep `filterFuncs` cheap or cache inside it. To find clients that relied on calling a function outside their own list (now answered with `can not find function`), compare the function names each client calls with the list `filterFuncs` returns for its token |
| `opt.authenticate` (server) (*) | A rejected promise left the request pending forever (and raised an unhandled rejection), and a non-Promise return value threw | A rejection, a throw or a falsy result means "not authenticated". A plain (non-Promise) return value is accepted | None |
| `opt.authenticate`, `opt.filterFuncs` given but not a function (server) (*) | Treated as "not given": no authentication and no filtering, so a mistyped value (`authenticate: 'yes'`, `authenticate: true`) silently let every call through | Throws when the server is created: `invalid opt.authenticate: must be a function` or `invalid opt.filterFuncs: must be a function` (fixed text, the value is not echoed; also with `opt.debug: true`, and also when `serverHapi` is given, in which case nothing is mounted). `undefined` and `null` still mean "not given" | Pass a function, or remove the key |
| Failure to start the server, and failures of `opt.onClientChange` (server) (*) | A server that could not start (port in use, an invalid entry in `routes`) left an unhandled rejection, which ends a Node process by default. A listener that threw ended the request with HTTP 500 when it threw at the start of the request (and left that connection registered), or raised an unhandled rejection when it threw at the end | Both are caught and reported through `opt.funLog(msg, { fn, reason })`, or `console.warn` when `funLog` is not a function (`opt.debug` is not needed). `reason` is `'start'` or `'onClientChange'`; `msg` is fixed wording plus the error type and code only, for example `[w-comor-hapi WComorHapiServer] server start failed (Error EADDRINUSE)` or `[w-comor-hapi WComorHapiServer] onClientChange failed (TypeError)`, never the error message or stack. A request is served as if the listener had succeeded. The process is not ended; a server that failed to start does not serve (the constructor still returns no handle) | If a process manager restarted the process when the port was taken, end it yourself from `funLog` when `reason` is `'start'`, or check that the port answers. Catch inside your own `onClientChange` when you need its error message |
| Error messages in the response (server) (*) | `can not find: <func>` and `can not authenticate token: <token>` echoed the function name and the token | `{ err: 'can not find function' }` and `{ err: 'can not authenticate token' }` (fixed wording, nothing from the request) | Match the new text if your code compared it |
| A server function that throws or rejects | The request ended with an HTTP 500 and the real reason was lost (`Cannot throw non-error object` for a rejected non-Error) | HTTP 200 with `output: { err, name, code }` and `reject: true` (`name` and `code` only for an `Error`; `code` only when it is a string or a number; no stack; `err` is `unknown error` when the thrown value cannot be turned into text). A `reject` field sent in the request is dropped, so only a real failure sets it. `w-comor-hapi-client` rejects the call with that `output`; a client built from an older version resolves it as `{ err, ... }` | Use the client of the same version |
| `opt.url`, `opt.token` (client) (*) | `!opt.url` and `!opt.token` were replaced and written back into the caller's `opt` (a frozen `opt` threw) | Read without writing back. A value that is not a non-empty string (for example a number token) takes the default `'http://localhost:8080/api'` / `'*'` (for `token` this was changed again after 1.1.74, see the notes above). `opt.error` and `opt.reconn` are read once when the client is created | Pass strings |
| `funcs` answer (client) (*) | Only the existence of the key was checked | `funcs` must be an array (an empty array is valid); otherwise `opt.error('no funcs')` is called and the client retries | None |
| `onClientChange(clients, opt)` (server) (*) | `opt` was the cloned `opt` with defaults applied | `opt` is a shallow copy of the caller's `opt` with the effective `port`, `apiName` and `routes`; `opt.port` in the README example still works | None |

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-comor-hapi/global.html).