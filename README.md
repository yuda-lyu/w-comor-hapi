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
- 適用:以`opt.authenticate`驗證token,並以`opt.filterFuncs`依token限制可呼叫之函數(驗證不通過或無此函數時,呼叫為resolve `{ err }`)
- 適用:已有hapi伺服器時,以`opt.serverHapi`把呼叫路由掛入該伺服器
- 不適用:單次執行逾5分鐘之函數(呼叫路由之socket逾時固定為5分鐘)
- 不適用:大檔切片上傳與串流下載,請用`w-conver-hapi`
- 不適用:伺服端主動推播,請用`w-conver-ws`、`w-conver-socketio`或`w-serv-broadcast`
- 不適用:前後端資料表同步,請用`w-serv-webdata`或`w-serv-hapi`

## API 一覽
<!-- wpt:api:start -->

| 名稱 | 參數 | 說明 |
| --- | --- | --- |
| WComorHapiClient | opt, [opt.url], [opt.token], opt.error, opt.reconn, [opt.debug], [opt.funLog] | 建立http API使用者(Node.js與Browser)端物件 |
| WComorHapiServer | opt, [opt.serverHapi], [opt.port], [opt.apiName], [opt.authenticate], [opt.filterFuncs], [opt.onClientChange], [opt.funcs], [opt.routes], [opt.debug], [opt.funLog] | 建立http API伺服器 |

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
    authenticate: function(token) { 
        //authenticate user by token
        return new Promise(function(resolve, reject) {
            setTimeout(function() {
                resolve(true)
            }, 1000)
        })
    },
    filterFuncs: function(token, funcs) {
        //resolve funcs by authenticating user
        return new Promise(function(resolve, reject) {
            funcs = funcs.filter(function(v) {
                return v.indexOf('Hide') < 0
            })
            resolve(funcs)
        })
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
        'addHide': function({ p1, p2 }) {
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
```

#### Example for `w-comor-hapi-client`:
> **Link:** [[dev source code](https://github.com/yuda-lyu/w-comor-hapi/blob/master/scla.mjs)]
```alias
import WComorHapiClient from 'w-comor-hapi/dist/w-comor-hapi-client.umd.js'

//opt
let opt = {
    url: 'http://localhost:8080/api',
    token: '*',
    error: function(err) {
        console.log('client nodejs: error:', err)
    },
    reconn: function() {
        console.log('client nodejs: reconn')
    },
}

//WComorHapiClient
new WComorHapiClient(opt)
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

Add script for axios.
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
    token: '*',
    error: function(err) {
        console.log('client web: error:', err)
    },
    reconn: function() {
        console.log('client web: reconn')
    },
}

//WComorHapiClient
let WComorHapiClient = window['w-comor-hapi-client']
new WComorHapiClient(opt)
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

//伺服端
new WComorHapiServer({
    port: 8080,
    apiName: 'api',
    funcs: {
        add: async ({ p1, p2 }) => p1 + p2,
    },
})

//使用端, 伺服端尚未就緒時每秒重試
new WComorHapiClient({ url: 'http://localhost:8080/api' })
    .then(async (wo) => {
        let r = await wo.add({ p1: 1, p2: 2 })
        console.log(r)
        // => 3
        process.exit(0) //示範用: 本套件自建之伺服器未提供停止方法
    })
```

## Upgrade notes: opt reading, port, calls and errors

`w-comor-hapi-server` and `w-comor-hapi-client` now read `opt` with wsemi `getOptReader` (own properties of a plain object, each key read once). `opt` is no longer deep-cloned or written back, so an external hapi server passed as `opt.serverHapi` keeps working, and the caller's `opt` is never modified.

### Breaking changes

| Item | Before | Now | What to do |
| --- | --- | --- | --- |
| `opt.serverHapi` (server) | `cloneDeep(opt)` also cloned the hapi server, and `serverHapi.route(api)` threw `Cannot read private member #topo`, so an external hapi server could not be used | The reference is kept and the api route is added to it. A truthy `serverHapi` without a `route` function throws `invalid opt.serverHapi: must be a hapi server object` (a falsy value still means "start my own server") | Pass the hapi server object as is |
| `opt.port` (server) | Any truthy value was passed to hapi (`'abc'`, `Infinity`, `70000`), and a falsy value (`0`, `''`, `false`) became `8080` | Not given (`undefined`, `null`) is `8080`. Given but not an integer from 1 to 65535 throws (a string that holds an integer, such as `'8083'`, `' 8083 '` or `'8084.0'`, is accepted and converted to a number) `invalid opt.port: must be an integer from 1 to 65535`. This also applies when `serverHapi` is given | Fix an invalid `port`, or remove it to use `8080` |
| `opt` itself (server) | Any value was cloned | `undefined` and `null` mean "not given"; an array, a function, a class instance or another non-plain object throws `invalid opt: must be a readable object` | Pass a plain object |
| `opt.apiName`, `opt.routes`, `opt.funcs` (server) | Truthy non-string `apiName` was used as it was, `routes` that was not an array was iterated, `funcs` that was not a plain object was read with `keys()` (a string gave the names `'0'`, `'1'`, ...), and non-function members were listed | Invalid values (non-empty string for `apiName`, array for `routes`, plain object for `funcs`) take the defaults (`'api'`, `[]`, `{}`), and only function members of `funcs` are exposed. Set `opt.debug: true` (optionally with `opt.funLog`) to get a warning for each invalid key | Check the value types |
| `opt.filterFuncs` (server) | The result of the last `getFuncs` replaced the function list of the whole server, so other tokens saw a changed list, and a call was never checked against the list of its own token | The list is computed per token on every `getFuncs` and on every call of a function that exists in `opt.funcs`: `filterFuncs(token, copyOfAllNames)` is called for each of those requests (a request whose function name is not in `opt.funcs` is answered `can not find function` without calling it), and a function is called only if the token's list contains it. A result that is not an array means no function; names that are not real functions are dropped | Keep `filterFuncs` cheap or cache inside it. To find clients that relied on calling a function outside their own list (now answered with `can not find function`), compare the function names each client calls with the list `filterFuncs` returns for its token |
| `opt.authenticate` (server) | A rejected promise left the request pending forever (and raised an unhandled rejection), and a non-Promise return value threw | A rejection, a throw or a falsy result means "not authenticated". A plain (non-Promise) return value is accepted | None |
| `opt.authenticate`, `opt.filterFuncs` given but not a function (server) | Treated as "not given": no authentication and no filtering, so a mistyped value (`authenticate: 'yes'`, `authenticate: true`) silently let every call through | Throws when the server is created: `invalid opt.authenticate: must be a function` or `invalid opt.filterFuncs: must be a function` (fixed text, the value is not echoed; also with `opt.debug: true`, and also when `serverHapi` is given, in which case nothing is mounted). `undefined` and `null` still mean "not given" | Pass a function, or remove the key |
| Failure to start the server, and failures of `opt.onClientChange` (server) | A server that could not start (port in use, an invalid entry in `routes`) left an unhandled rejection, which ends a Node process by default. A listener that threw ended the request with HTTP 500 when it threw at the start of the request (and left that connection registered), or raised an unhandled rejection when it threw at the end | Both are caught and reported through `opt.funLog(msg, { fn, reason })`, or `console.warn` when `funLog` is not a function (`opt.debug` is not needed). `reason` is `'start'` or `'onClientChange'`; `msg` is fixed wording plus the error type and code only, for example `[w-comor-hapi WComorHapiServer] server start failed (Error EADDRINUSE)` or `[w-comor-hapi WComorHapiServer] onClientChange failed (TypeError)`, never the error message or stack. A request is served as if the listener had succeeded. The process is not ended; a server that failed to start does not serve (the constructor still returns no handle) | If a process manager restarted the process when the port was taken, end it yourself from `funLog` when `reason` is `'start'`, or check that the port answers. Catch inside your own `onClientChange` when you need its error message |
| Error messages in the response (server) | `can not find: <func>` and `can not authenticate token: <token>` echoed the function name and the token | `{ err: 'can not find function' }` and `{ err: 'can not authenticate token' }` (fixed wording, nothing from the request) | Match the new text if your code compared it |
| A server function that throws or rejects | The request ended with an HTTP 500 and the real reason was lost (`Cannot throw non-error object` for a rejected non-Error) | HTTP 200 with `output: { err, name, code }` and `reject: true` (`name` and `code` only for an `Error`; `code` only when it is a string or a number; no stack; `err` is `unknown error` when the thrown value cannot be turned into text). A `reject` field sent in the request is dropped, so only a real failure sets it. `w-comor-hapi-client` rejects the call with that `output`; a client built from an older version resolves it as `{ err, ... }` | Use the client of the same version |
| `opt.url`, `opt.token` (client) | `!opt.url` and `!opt.token` were replaced and written back into the caller's `opt` (a frozen `opt` threw) | Read without writing back. A value that is not a non-empty string (for example a number token) takes the default `'http://localhost:8080/api'` / `'*'`. `opt.error` and `opt.reconn` are read once when the client is created | Pass strings |
| `funcs` answer (client) | Only the existence of the key was checked | `funcs` must be an array (an empty array is valid); otherwise `opt.error('no funcs')` is called and the client retries | None |
| `onClientChange(clients, opt)` (server) | `opt` was the cloned `opt` with defaults applied | `opt` is a shallow copy of the caller's `opt` with the effective `port`, `apiName` and `routes`; `opt.port` in the README example still works | None |

## Documentation
To view documentation or get support, visit [docs](https://yuda-lyu.github.io/w-comor-hapi/global.html).