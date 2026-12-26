import WComorHapiServer from './src/WComorHapiServer.mjs'
//import WComorHapiServer from './dist/w-comor-hapi-server.umd.js'

function random(min, max) {
    return Math.floor(Math.random() * max) + min
}

let opt = {
    port: 8080,
    apiName: 'api',
    authenticate: async (token) => {
        //只有true才通過, 其他一律不通過
        return ['token-of-user', 'token-of-admin'].includes(token)
    },
    filterFuncs: async (token, funcs) => {
        //逐一列出各使用者可呼叫之函數, 未列者(含日後新增之函數)一律不開放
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
            gate: 'public', //任何人可用, 須通過驗證者改為'login'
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
        //srv.close()可關閉伺服器
    })
    .catch(function(err) {
        console.log('server: can not start', err)
    })

//node srv.mjs
