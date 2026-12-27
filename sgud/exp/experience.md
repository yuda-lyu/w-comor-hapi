# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.過長時抽出舊者為`experience_<年月日>.md`,並於本檔註明何時抽出.

## 2026-12-26 名單失敗而沒有可用之 `opt.error` 之提示(晚於 1.1.76)

- **測試輔助不可由 `async` 函數回傳尚未落定之使用者端**:使用者端本身為 Promise,`async` 函數回傳之即等待其落定,案例卡到逾時而看似產品懸置;放入外層陣列,由各案自取.
- **全域 `axios` 沒有非同步之請求攔截器時,`adapter` 於建構當下即同步被呼叫**(1.22.0):處理函數內要取用[剛建立之使用者端]者,須先讓出一輪.原案因取到 `undefined` 而拋錯,仍屬[取名單失敗],在沒有提示之改前版照樣為綠.
- **同一案不連續建立兩個以計次判斷之使用者端**:前一個仍每秒重試,會計入後一個之次數.
- **[先排定重試再通知]之差異只在殘留之計時器**:於回呼內關閉者,次序相反時其後之重試仍會被擋下而看不出;須計算到時而執行之計時器數.

## 2026-12-26 組包、重入關閉、兩種掛載方式各自驗證

- **判定與送出須為同一次序列化**:先組 `{ [key]: v }` 之字串,得 `{}` 即為無法傳輸,其後以字串接上其餘欄位,不再序列化同一個值(`packField`,同族四套件同一份).測試以 `toJSON` 之呼叫次數為 1 斷言,並含依次數、依鍵回傳不同值者.
- **無法傳輸分兩種**:會拋錯者(BigInt、循環參照)與序列化後消失者(函數、Symbol、`toJSON` 回傳 `undefined`),檢查與測試皆須兩種並列.
- **冪等之關閉函數須先記下 Promise 再執行關閉動作**,並有「於使用方之回呼內再呼叫一次」之案.
- **修正掛在自建伺服器物件上者,外部伺服器模式須另驗**:同一項服務有兩種掛載方式時,只及於其一之寫法不會使另一種之測試轉紅,因為那一種根本沒有案.本輪以同一張矩陣跑兩種模式,才看出外部模式須於 api 路由自行處理.
- **矩陣於改前版得 0 格不良時,先懷疑矩陣**:須先在改前版重現,才採信改後之 0;本輪第一版矩陣少了兩個軸,改前版亦全綠.
- **由數個部分組成之修正,逐部分改回驗證**:整體改回會紅,不代表每一部分都有測試守住.本輪逐項改回時有五個部分改回後仍全綠,原因皆為既有案例走不到該部分;補案後各自轉紅.
- **組回覆之擴充內多等一輪,只用於需要之錯誤**:對每則錯誤皆等一輪時,連線之結束時點隨之改變,另一種模式之案轉紅.
- **以 `events.once(連線, 'close')` 等關閉者,連線以 `error` 結束時該 Promise 會被拒絕**(連線重設即是);須等 `close` 而不論有無錯誤時,自行以 `on` 掛監聽.
- **`Readable.from()` 預設為物件模式**,交給 hapi 當回覆會被拒;測試以之作一般串流時須給 `{ objectMode: false }`.

## 2026-12-25 變異檢查補案、全機滿載時之選項次序

- **`axios` 之標頭值為 `false` 時,其後之 `set()` 不帶覆寫旗標即不生效**(1.22.0:`_rewrite === undefined && self[key] !== false`):請求攔截器以 `cfg.headers.set('Authorization', false)` 表示不送該標頭,自包之 adapter 寫回時若只寫 `headers.set(own)`,請求便不帶權杖。只以[改成別的值][刪去]兩種攔截器測時,拿掉旗標仍全綠,須另有[設為 `false`]一案。
- **`allowAbsoluteUrls: false` 只在有 `baseURL` 時才把兩者相接**:沒有 `baseURL` 者仍為原網址,應照常重試。測試須含[給了 `allowAbsoluteUrls: false` 而沒有 `baseURL`]一格,否則判定網址時所代入之 `baseURL` 預設值寫錯也看不出來。
- **變異項數多而機器滿載時,先挑再跑**:變異工具於每一項之前等候 CPU 降下,每項可達數分鐘,依行號由前往後跑時,時限內只及於前段。改以自訂規格檔依[拒絕、權限、上限、關閉、清理、逾時、錯誤通報]之次序列出各項,各帶其測試檔,任何時候停下都已跑完最要緊者;換段要重新排隊,故一段跑到時限再於兩項之間停下。
- **滿載時之判殺要逐項核對紅案之名稱**:使用者端 `close()` 之 `clearTimeout` 拿掉後,最先轉紅的是另起子行程之名單綁定案(子行程啟動過慢而逾時),與該改動無關;改以較長之單案時限、不在第一個紅案停下而單獨重跑,才由[關閉後不再重連]之案擊殺。
- **判等價先以同一批輸入對拍原版與變異版,並放入已知會被測出之變異作對照**:讀碼認為等價者有一項(`a || b && c` 之優先次序)對拍出差異。

## 2026-12-24 使用端之回呼拋錯、序列化途中關閉

- **回呼拋錯改於下一輪事件迴圈拋出後,不能再於測試行程內以假時鐘測**:`node:test` 之 `mock.timers` 推進時,計時器回呼之拋錯會由 `tick()` 直接拋出,且該計時器留在佇列中,其後每次推進都再拋一次並擋住其他計時器(Node 26 實測)。改於子行程以真實時間執行,以 `uncaughtException` 收下並比對是否為同一個物件。
- **只收 `uncaughtException` 分不出改前改後**:沒有 `unhandledRejection` 處理者時,未處理之拒絕也會送到 `uncaughtException`,須另比對其第 2 引數(`'uncaughtException'` 或 `'unhandledRejection'`);此時所拋之值若不是 `Error`,會被 Node.js 換成另一個錯誤物件,不再是原物件。
- **否定斷言(其後不再重連)以同時進行之另一案為界**:有關閉之案先起,待未關閉之案都已重試兩次並連上才取結果,不另定等待時間。
- **`JSON.stringify` 會執行使用方之程式**(`toJSON`、存取器),其內可能呼叫 `close()`:凡「先查是否已關閉,再序列化,再登記等候」者都有空窗,登記在關閉之後即無人使其失敗。是否已關閉須於序列化之後、登記之前判定。

## 2026-12-24 名單綁定以路徑判斷、與次序無關、名稱 `then`

- **函數名稱要以路徑判斷,不以原字串判斷**:`lodash` 把 `then`、`["then"]`、`[then]` 視為同一處,只比對字串 `then` 會漏;以字串長度代替[上層先於下層]亦只對點寫法成立,`["user"]` 比 `user.x` 長而排在後面。先以 `toPath` 剖析,比段數與各段。
- **`toPath` 與 `set` 對不成對之括號解讀不同**:`toPath('a[')` 得 `['a']`,`set(o, 'a[', f)` 則以整個字串為鍵。改以 `toPath` 之結果判斷時,寫入也要給路徑陣列,不可再給原字串。
- **`toPath` 對過長之名稱會拋錯**(正規表示式之堆疊用盡):放在排序之鍵函數內時,一個名稱就使整份名單失敗。先以 `attempt` 逐名剖析再排序。
- **數字段以陣列為容器會多出兩種衝突**:`has` 把陣列之空位視為已存在(`set(wo, 'v.1', f)` 之後 `has(wo, 'v.0')` 為 `true`),且陣列自有 `length`。中間段一律建立普通物件即無此問題。
- **嚴格模式函數之 `caller`、`arguments` 是繼承而來之存取器,讀寫皆拋錯**:以賦值放入同名之鍵會失敗;以 `Object.defineProperty` 直接建立自有屬性則可,並一併避開繼承而來之唯讀屬性。
- **驗「與次序無關」要跑全部排列並比整個物件**:只比可否呼叫時,容器一次是陣列、一次是一般物件而看不出;以 `util.inspect` 之全文比對。排序有多個鍵時,每一鍵各要有只靠它才分得出之案(段數:`["user"]` 與 `user.x`;長度:`["b"]` 與 `b`;名稱:`a["b"]` 與 `a['b']`),否則拿掉該鍵仍全綠。
- **由 Promise 交出之物件不可帶名為 `then` 之函數**:會被當成 thenable,外層 Promise 永不落定,且該函數被自動呼叫(於本套件即為伺服端之函數被執行)。改前版以名單 `['then', 'ok']` 實測,建構停在未落定而伺服端收到對 `then` 之呼叫。
- **自走路徑時,上一段可能是字串或數字**:`user.name.x` 之 `user.name` 為函數本身之字串屬性,往下寫入前須先確認上一段為物件或函數,否則建立屬性時拋錯。

## 2026-12-24 外部伺服器之擴充、網址判定與全域 `axios`(審查後修正)

- **判斷原因要看原因本身,不看錯誤長什麼樣**:原以[錯誤沒有 `request` 亦沒有 `response`]判定網址無效,但本體超過 `maxBodyLength`、標頭名稱不合法、代理之環境變數不合法、自備 adapter 之任何錯誤都是同一形狀,好網址會因此停止重試;反之 fetch 對 `ftp:` 之錯誤帶有 `request`,壞網址會無限重試。改為 adapter 失敗後直接剖析最終網址(`axios.getUri` 依同一套規則組成 `baseURL` 與 `url`)。
- **hapi 之路由自帶同名 `ext` 時,伺服器以 `routes.ext` 設之預設被取代而不合併**:掛入他人伺服器之路由須自行讀 `server.settings.routes.ext`(驗證後恆為陣列)併入,否則對方之把關對此路由失效,而且沒有任何錯誤或警告。
- **`onPreResponse` 回傳錯誤物件或帶 takeover 記號之回覆時,其後之擴充不再執行;回傳一般回覆則會繼續**:要讓外部伺服器之後段擴充照常執行,錯誤須另組為一般回覆。代價是 hapi 不再視為錯誤,`server.events` 之 `request` 事件收不到該筆。測試內把 `req.response` 原樣交回也會中此情形(拒絕回覆帶有 takeover),改標頭後應回 `h.continue`。
- **`req.info` 帶有可列舉之 `_request`**:交給使用方回呼之物件不能直接放 hapi 之物件,否則由它可一路取得原標頭內之權杖;只刪 `headers.authorization` 不夠。以 `util.inspect(…, { depth: null, showHidden: true })` 找權杖字樣可驗整棵物件樹,並先斷言原物件找得到作為前提。
- **`axios` 之標頭與本體要在最後一刻寫回**:請求攔截器可改 `data`、標頭與 `auth`,`axios.defaults.auth` 會使 adapter 刪去 `Authorization`。寫回本體時,描述舊本體之 `Content-Length`、`Content-Encoding` 也要刪,否則伺服端以錯誤之長度或壓縮方式解讀。大小寫不同之同名標頭不必自行合併:`axios` 於呼叫 adapter 前已合併(拿掉合併那一行後測試仍全綠,查證後刪去)。
- **hapi 無法把不可擴充之 `Error` 轉為錯誤回覆**:它就地在該物件上加屬性。測試或使用方以 `Object.freeze` 包錯誤時留意。
- **替身物件以 Proxy 對任何屬性都回傳函數時,`then` 也是函數**:它被 `await` 或由 `async` 函數回傳時永不落定,案例卡到逾時而看似產品懸置。替身只列出用得到之方法。

## 2026-12-24 驗證早於本體、回覆形狀、`gate` 與關閉

- **hapi 之請求生命週期,`onPreAuth` 早於讀取本體**:驗證放在這裡,不通過者不讀、不解壓、不解析。以 `h.response(…).takeover()` 結束時不再走其後之階段,但路由之 `onPreResponse` 仍會經過。
- **hapi 讀取本體失敗(超過上限、逾時)後會先收完剩餘本體才回覆,收完一事沒有時限**:只設 `payload.maxBytes` 與 `payload.timeout` 不足以限制連線之存續,須另起計時器中斷。該計時器要在三處清除:開始執行處理函數(其任務已結束,不留到函數做完)、連線之 `close`、以及「設定之前請求端已斷線」——此時 `close` 已發過,不會再清,故先看 `req.raw.res.destroyed`,已斷線者不設。
- **GET 路由之 `route.settings.payload` 為 `null`**(不是預設值物件):共用之驗證函數讀其 `maxBytes` 前要先容許 `null`,否則 `gate: 'login'` 之 GET 路由一律 500。
- **路由之 `ext.onPreAuth` 是取代而不是疊加**:把驗證掛在使用方之路由設定上時,使用方自己之 `ext.onPreAuth`(或以舊鍵 `config` 給之設定)會與之衝突,故直接拒絕該設定,而不是默默合併。
- **判定「請求根本建不起來」要放在 axios 之 adapter 內**:在 `axios(…)` 之後判定時,全域之回應攔截器可能已把錯誤換成別的值,好網址會被誤判成無效而停止重試。(以錯誤有無 `request`、`response` 判定之作法已於同日推翻,改看網址本身,見下一節第一則。)
- **`lodash set(wo, 'user.name', f)` 於 `user` 已綁為函數時拋錯**:函數之 `name` 屬性為唯讀,嚴格模式下賦值拋錯;`user.foo` 則不會。原寫法使整份名單失敗而無限重試,改為逐名攔錯。
- **先排定重試、再呼叫使用方之錯誤回呼**:回呼拋錯時重試仍在;回呼內呼叫 `close()` 時,該計時器也已存在而能被清除。順序相反時兩者各壞一個。
- **模擬外部伺服器自己之驗證策略拒絕**:`h.unauthenticated(new Error(…))` 得 500 而不是 401;hapi 只對帶 `isMissing: true` 與 `output.headers` 之錯誤(Boom 之形狀)回 401。
- **建構子改為回傳 Promise 時,`async` 函數在第一個 `await` 之前是同步執行**:外部伺服器之掛載仍於建構當下完成,呼叫端不必先等 Promise 才能啟動自己之伺服器;同時其內之拋錯都成為 reject,不需另包 `try/catch`。
- **修前紅之複本須調整測試工具**:修前版不收 `port: 0`、不回傳埠與 `close`,直接跑新測試時全部卡在「取不到埠」而看不出各案之紅因。只改複本內 `boot` 之啟動方式(不改案例),使失敗訊息是該案所驗之行為。
- **Node 對已完整收完之請求呼叫 `req.destroy()` 不會斷線**(`readableEnded` 且 `complete` 者只作收尾):所以「慢函數不被切斷」之案在計時器忘了清除、甚至時限設錯時仍全綠,證明不了清除有效。要驗清除,於函數開始執行之當下數尚存之計時器;要驗某路由不受時限,須用**本體還沒收完**之請求。
- **共用之 `axios` 實例,其全域設定要逐項決定沿用或隔離,各有一案**:`adapter` 與 `env.fetch` 沿用(使用方以此換掉傳輸方式),`transformRequest` 隔離(本文已自行序列化,再轉換即成為別的內容),攔截器之改寫不得影響網址是否有效之判定。這些引數與屬性拿掉後,一般案例仍全綠,只有「改了全域設定」之案才看得出;案末須還原全域設定。

## 2026-12-22 錯誤回覆改用 wsemi `cvErr`、無法傳輸之回傳值、使用者端 `token`

- **換用共用函數前,先拿同一批值對「舊寫法」與「新函數」對拍**:任務表只列幾類差異、其餘寫「不變」,實際對拍出的差異多很多(`code`/`name` 為空字串即不帶、非字串 `message`、`Date`/`Map`/`Set`/`RegExp`/`Buffer`、`toJSON` 回傳 `undefined`、循環物件由 `[object Object]` 改送遮蔽後之內容、存取器拋錯)。README 之行為變更與既有斷言之改寫依對拍結果寫,不照抄任務表。
- **`JSON.stringify` 對函數、Symbol、`toJSON` 回傳 `undefined` 者不拋錯,只是省略鍵**:回覆缺 `output` 時,使用者端把它當成功 resolve `undefined`。只靠序列化之 `try/catch` 接不到,須在組回覆前另判;只對「有 `toJSON` 之物件」試序列化,否則一般物件會被序列化兩次(getter 被讀兩次)。以「計數 getter 只讀一次」之案釘住(`mutcheck` 之 `&&`→`||` 存活即缺此案)。
- **「回覆不含原始碼」用哨兵字串斷言**:被丟出之函數本文寫入固定哨兵,斷言連線上之原文不含哨兵、`function `、`\n    at `、`.mjs` 與帳密;只比函數全文會因跳脫而漏判。
- **檢查實際連線上之原文**:使用者端看到的是解析後之物件,憑證與原始碼是否外洩須以 `axios` 取原始回覆文字(`responseType: 'text'`)斷言。
- **交付前掃一次行內空白**:以「刪除行與新增行去全部空白後相同、去首尾空白後仍不同」之配對掃描 `git diff`;本次在被刪整段之下一行註解抓到少一格(`//report, `),lint 與測試皆不會發現。

## 2026-12-07 修正輪之續(authenticate/filterFuncs 嚴格、啟動與監聽函數失敗之回報)

- **要觀察「埠被占用」須用真實占用,不用替身拋錯**:以 `net.createServer().listen(0, '127.0.0.1')` 占住一個埠,再讓 `Hapi.server` 之包裝(`realHapiAtZero(port)`)把被測物傳入之 `port` 強制改為該埠,hapi 才會真的以 `EADDRINUSE` 拒絕 `start()`;訊息只取錯誤型別與 `code`(`(Error EADDRINUSE)`),不含埠號。另以 `routes` 無效(`server.route` 拋錯、訊息含路由文字)驗證「訊息不得回顯內容」。
- **執行期回報之出口不可綁 `debug`**:`getOptReader` 之 `rd.funLog` 只在 `opt.debug === true` 時非 null,執行期失敗(啟動、監聽函數)之回報須在未開 `debug` 時也到得了,故改以 `rd.read('funLog')` 取原值,是函數即呼叫、否則 `console.warn`;回報函數自身以 `try/catch` 包住,`funLog` 拋錯或 reject 皆不外溢(測試以 `process.on('unhandledRejection')` 計數)。
- **回報內容只放安全摘要**(規格〈診斷輸出與遮罩〉):`getDiagBriefErr(e, { format: 'text' })` 得 `(Error EADDRINUSE)`、`(TypeError)`、`(string)`、`(null)`、`(object)`,不含 `message`;測試以「祕密字串不出現在訊息」與「埠號不出現」斷言。
- **呼叫使用者回呼之固定寫法**:`try { Promise.resolve(fn(...)).catch(report) } catch (e) { report(e) }`——同步拋與回傳之 rejection 兩種皆接住;只寫其一,另一種會成為 unhandled rejection 或打斷請求。測試兩種各一案。
- **mocha 不會因 `unhandledRejection` 而失敗**:測試須自行 `process.on('unhandledRejection')` 收集,且收集前至少讓出兩次 `setImmediate`(拒絕之偵測在微任務清空之後);收集器可能對同一拒絕見到重複,以 `Set` 去重。
- **把某鍵由寬鬆改嚴格時,先 Grep 測試中餵該鍵無效值之案**:`authenticate`/`filterFuncs` 改為 `rd.strict` 後,原「K3 於 debug 下對無效值警告」之測試仍傳 `authenticate: 5, filterFuncs: 5` 而轉紅;須改傳其餘仍為寬鬆之鍵(同時核對其警告文字不變)。另原「`authenticate` 非函數即不驗證」之案改為只測 `undefined`/`null`(視為未給)。
- **建構子回傳控制把手之評估(結論:本輪不做)**:`new` 之建構子回傳物件會取代實例,看似可純加法;但要真正有用須定義 `close()` 之語意(外部傳入之 `serverHapi` 是否由本套件關閉、進行中請求、`start` 尚未完成即 `close` 之競態、`ready` 之 promise 於啟動失敗時之拒絕與 unhandled rejection 契約),且不帶 `new` 呼叫時 `this` 為 `undefined`(ESM 嚴格模式)。屬生命週期設計,依裁示只列報告,另案。
- **逐次回報而不去重**:持續失敗之監聽函數每次請求之開始與結束各回報一次(一請求兩行);未做節流,因去重須決定視窗與鍵,屬另案。README 之 Breaking changes 已寫明。
- **行為變更要寫明給依賴「崩潰即重啟」之使用者**:埠被占用過去使程序以 unhandled rejection 結束(程序管理員會重啟),現改為只回報、程序續活;README 建議於 `funLog` 內對 `reason === 'start'` 自行結束程序。

## 2026-12-07 讀 opt、port 嚴格、驗證與函數呼叫缺陷之修正輪

- **`cloneDeep(opt)` 會連外部傳入之 hapi 伺服器實例一併深拷貝**:複本之 `route()` 拋 `Cannot read private member #topo`,外部伺服器用法完全失效,而舊測試只有佔位案(`1 === 1`)從未走到。凡 opt 內可能含有私有欄位之實例(伺服器、連線、資料庫物件),一律保留參照、改以 `getOptReader` 逐鍵讀取,不複製 opt。
- **測試獨立啟動路徑:`Hapi.server` 可替換**。`@hapi/hapi` 為 CJS,`import Hapi from '@hapi/hapi'` 取得之是可寫之 `module.exports`,測試把 `Hapi.server` 暫換為(a)不綁埠之替身,可斷言傳入 hapi 之設定(`port` 型別與預設、`routes`、路由掛載順序);(b)包裝,改為綁 `127.0.0.1` 之 `port 0` 並於 `start()` 完成時通知,可對獨立啟動之伺服器發真實請求且不占固定埠。建構子不回傳把手,包裝同時是取得實例以便停止之唯一辦法。替換須在 `finally` 還原。
- **同一組行為案以 `mode`(外部伺服器 / 獨立啟動)各跑一次**:修前版之外部伺服器模式全部因 `#topo` 而紅,只有獨立啟動模式能對修前版取得「合法呼叫之行為不變」之正向對照(修前 21 過),兩者缺一不可。
- **驗證「請求永懸」與「unhandled rejection」**:`fetch` 加 `AbortSignal.timeout` 作有界等待(永懸即逾時而紅);unhandled rejection 以 `process.on('unhandledRejection')` 收集,斷言前讓出事件迴圈兩次,且對收集結果去重(同一拒絕會收到兩次)。
- **`async` 函數內 `try { return fn() } catch` 不會接住 `fn()` 回傳之 rejected promise**,須 `return await fn()`。驗證函數之 try/catch 即屬此形(變異「刪 await」被『reject 之請求回 200』之案擊殺)。
- **wsemi `getOptReader` 之警告每行程每 tag 每鍵只出一次**:測試 `opt.debug` 之警告前先 `getOptReader.resetWarned()`;未開 `debug` 者不得有任何警告(另有一案以 `console.warn` 替身斷言)。
- **`rd.strictInt('port', 8080, { use: 'port' })`**:`use:'port'` 為 1~65535,故 `0`、`''`、`false` 現在都被拒(舊版皆取 8080);整數字串轉為數值(`' 8083 '`、`'8084.0'` 皆收)。
- **wsemi `arrHas(vtar, vhas)` 把陣列 `vhas` 當集合**(任一元素在 `vtar` 內即 true),函數名稱判定不可用它;改 `isestr(func) && funcs.includes(func)`。
- **autocrlf 與混合換行**:此庫工作樹為 CRLF 與 LF 混合(`git ls-files --eol` 顯示 `w/mixed`),以 Write 整檔改寫為 LF 後 `git diff` 仍只顯示實質改動(索引為 LF)。
- **機械變異檢查(`mutcheck`)之存活者多為等價**:回呼型選項以 `rd(key, null, isfun, …)` 讀取後僅經 `isfun` 判定使用者,其預設 `null` 變 `undefined` 不可觀察;`Object.assign({}, undefined)` 為 `{}`;`packErr` 之初值被每條路徑覆蓋;`authenticate` 之 catch 回 `false` 或 `undefined` 對 `if (vd)` 同為假。判等價時附可重跑之證據(Grep 使用處皆在 `isfun` 之後、單行 `node -e`),不以「看起來一樣」記錄。
- **唯讀外審派工**:審查者即使被明寫「不得用 shell」,仍可能先呼叫 `pwd`;唯讀鎖之 `bash: ask` 被自動拒絕會使整個工作階段結束(離開碼 0,轉接器回 `errorType: 'denied'`)。派工即給 `continueLoopOnDeny: true`,並於提示詞寫明以 Glob 列目錄。
- **外審 `finish_reason=length`(轉接器回 `errorType: 'incomplete'`)**:審查者讀完十餘個檔後,在彙整步驟之推理用滿 32000 token 而無任何可見輸出(前幾步推理各只有數十 token,到彙整才暴增)。它不是額度用盡,不改派 Go;對策是把審查拆成兩個較窄之任務(程式本體、測試與文件),各限讀取次數與報告字數,並於提示詞明寫「讀完立即作答、不要寫出全部思路」,兩個任務各約 4~8 分鐘完成。
- **回應物件若直接取自請求本文(`req.payload`),新增之傳輸欄位須先清除請求夾帶者**:`reject` 為本輪新增之傳輸欄位,舊版回應回顯請求之全部欄位,請求夾 `reject: true` 會使成功之呼叫被使用者端當成拒絕;`delete data['reject']` 置於 `execFunction` 開頭。
- **錯誤封裝函數本身不得再拋錯**:`String(err)` 對 null 原型物件、`toString` 或 `message` 存取器拋錯者會拋出,而 `JSON.stringify` 對循環物件亦拋錯,兩者疊用時 `catch` 內之 `String(err)` 再拋(探測確認:null 原型之循環物件、`toString` 拋錯之循環物件、`message` 存取器拋錯之 `Error` 三種)。`packErr` 外層再包一層 `try/catch`,最後退回固定之 `unknown error`。
- **以「opt 淺層複本」傳給回呼時,複製要容許存取器拋錯**:`Object.assign({}, opt)` 會觸發全部可列舉存取器;`getOptReader` 對拋錯之存取器取預設(視為未給),複製卻不容許,同一個鍵便出現兩種處置。僅在需要時(有給回呼)才複製,且複製失敗時退回只帶生效之設定。
- **修前紅之取法**:`tmp/<案名>/pre/` 放修前之 `src/`(此庫 `src/` 修前即 HEAD)與新測試,自專案根以 `mocha tmp/<案名>/pre/test/…` 執行:裸名匯入(`@hapi/hapi`、`wsemi`)自 `tmp` 向上解析到專案根之 `node_modules`,不需目錄連結。
