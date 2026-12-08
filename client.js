/**
 * Credit dashboard — browser half.
 *
 * Reads every freebie platform through the plugin that already owns it, so the
 * number shown here is the same number that plugin's own card shows:
 *
 *   channel-pack (dsh-our-free-model)  POST /api/channel-pack   (JSON-RPC)
 *   workbuddy                          GET  /plugins/dsh-connect-workbuddy/account-credits
 *   trae                               GET  /plugins/dsh-connect-trae/usage
 *   codearts                           GET  /api/codearts/status
 *
 * No credential is read here, no login surface is introduced, and nothing is
 * persisted except display preferences (order / collapse / interval).
 */
window.__ModuleLoader__.load({
  id: 'dsh-cyberegg',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useMemo } = React

    const PANEL_ID = 'dsh-cyberegg'
    const STORE_KEY = 'dsh-cyberegg/v1'
    const LEGACY_STORE_KEY = 'dsh-credit-dashboard/v1'
    const HOUR = 3600000
    const DAY_MS = 24 * HOUR
    const MINUTE = 60000

    /**
     * Upper bound for one plugin-route HTTP read.
     *
     * Reads run through a serial queue (one platform at a time, deliberately:
     * a burst is how these accounts get rate-limited), so a single routed read
     * that never settles blocks every platform behind it. The browser's own
     * default is measured in minutes, which is indistinguishable from a hung
     * panel — so each routed read carries its own deadline instead.
     */
    const HTTP_TIMEOUT_MS = 12000

    /**
     * How long a manual check-in waits for the upstream to actually post the
     * credits, and how often it re-reads the balance in that window.
     *
     * The verdict is always "did the balance increase", never "did the claim
     * route answer ok". A single fixed sleep guessed at this; polling either
     * catches the increase early or ends the window honestly — and a window
     * that ends without an increase is reported as a delayed settlement, not
     * as a failure, because only the upstream knows which one it is.
     */
    const CLAIM_SETTLE_TOTAL_MS = 6000
    const CLAIM_SETTLE_STEP_MS = 700

    /**
     * Notice marker for "the vendor itself withdrew this reward", as opposed to
     * "nothing happened to be claimable right now". The two read the same in the
     * upstream reply (Qoder answers both with 「当前没有可领取的活动」), but they
     * are different facts and must not share a sentence: one is permanent, the
     * other is a snapshot of this minute.
     */
    const VENDOR_CANCELED = 'vendor-canceled'

    // Copy ships inline because the loader factory can only require the browser
    // module table; locale/*.json stays as the declared resource for the bundle
    // page. Both are the same strings.
    const ZH = {
      tabLabel: '积分',
      title: '积分与签到',
      subtitle: '本机所有可白嫖平台的剩余积分与每日签到',
      refreshAll: '全部刷新',
      starRepo: '★ Star',
      starHint: '在 GitHub 上给本插件点 Star',
      refreshOne: '刷新',
      refreshing: '刷新中…',
      claim: '签到',
      claiming: '领取中…',
      collapse: '折叠',
      expand: '展开',
      interval: '刷新间隔',
      manual: '手动',
      lastUpdated: '上次更新',
      expiry: '最近过期',
      neverUpdated: '尚未读取',
      noAccount: '没有账号',
      noAccountBindPrefix: '没有账号，需要在',
      noAccountBindSuffix: '插件设置界面绑定',
      noAccountMobileclaw: '没有账号，需要先启动 MobileClaw App 并登录一次',
      creditUnit: '积分',
      accountsUnit: '个账号',
      totalCredit: '剩余合计',
      checkedIn: '已签到',
      todayArrived: '今日到账',
      notArrived: '未到账',
      linkPinHint: '点开会记下当前积分，领完回来刷新即可确认到账',
      pendingEvidence: '待确认',
      noBaselineNotice: '基线正在建立：今天首次读取余额，明日起可自动判定到账',
      notCheckedIn: '未签到',
      pendingRefresh: '待刷新',
      actionRequired: '需客户端开通',
      alreadyClaimed: '今天已领',
      noIncrease: '签到未生效',
      claimDelayed: '延迟超时',
      history: '近两天',
      currentOnly: '只有插件里「当前使用」的账号能签到',
      autoTag: '自动',
      openWeb: '去网页签到',
      autoDaily: '每日自动发放 · 当日 24:00 过期',
      autoGranted: '自动发放',
      autoPending: '未自动发放',
      linkGranted: '已发放',
      linkPending: '未发放',
      todayMove: '今日',
      autoAppLaunch: '每日自动发放 · 需每天启动 App',
      expiresToday: '（当日过期）',
      valid7d: '（发放后 7 天有效）',
      streak: '连续',
      dayUnit: '天',
      needLogin: '需登录',
      newsLabel: '赛博鸡蛋资讯',
      newsNote: '不为真实性负责，请谨慎辨别',
      expiryTitle: '到期预警',
      expiryNone: '无',
      expiry3: '3 天内',
      expiryNearest: '最近到期（不在 3 天内，仅供参考）',
      nearestExpiryOnly: '该日金额未知',
      expiryShow: '展开明细',
      expiryHide: '收起',
      expiringCycle: '周期末总共作废',
      permanentPool: '永久额度',
      expiringPool: '非永久额度',
      cycleExpiringPool: '本周期到期额度',
      detail: '积分详情',
      detailHint: '打开官网积分明细页',
      noteLoomy: '每日池 5000 · 每日登录后重置为 5000',
      noteMinimax: '签到 400/天 · 连签日 1000 · 1 个月有效',
      noteLingxi: '签到智点 · 有效期未验证 · 未经详实测试',
      noteWorkbuddy: '签到 100/天 · 30 天有效',
      noteWorkbuddyGlobal: '月度包 100 积分 · 每月刷新',
      noteTrae: '签到 100/天 · 30 天有效',
      noteTraeGlobal: '免费档 · 按美元计费 · 无积分池；详情见国际服官网',
      notSupported: '不支持',
      noteQoder: '每日领 100 · 约 30 天有效（资源包声明，未逐笔核对）',
      noteQoderCn: '官方已取消每日 100 积分登录奖励 · 仅剩资源包（约 30 天，未逐笔核对）',
      noteQoderGlobal: '官方已取消国际服的每日登录奖励 · 仅剩资源包（约 30 天，未逐笔核对）',
      qoderCanceled: '官方已取消签到奖励',
      noteCodearts: '签到 50/天 · 积分当日有效（1 天）· 套餐周期 30 天，周期末作废 · 规则以官方实际修改的为准',
      codeartsExpired: '华为云凭据已过期（access token 只有 2 小时），保活会把 token 续上 —— 稍等或去 CodeArts 卡片重新登录',
      codeartsExpiredNoKeeper: '华为云凭据已过期，且未开启保活（每 2 小时到期一次）—— 去 CodeArts 卡片重新登录',
      noteMobileclaw: '打卡礼 100 万 token/天 · 30 天有效 · 未经详实测试',
      noteTeleagent: '天翼 AI 星辰 · 每天签到 100 积分（额度以上游为准）',
      noteDoubao: '套餐额度 + 活动赠送额度（签到 200/天、周一翻倍、办公任务 +100，每笔 30 天）· 签到在豆包客户端里做，右侧按钮会打开它',
      openApp: '打开豆包',
      openAppHint: '点击后打开本机豆包客户端（签到在客户端里完成）',
      noteRaccoon: '每日 300（需网页签到）· 发放后 7 天有效',
      missingTitle: '未安装',
      missingBody: '这行数据来自该插件，装上之后才会出数：',
      missingRepo: '查看仓库',
      missingProfileHint: '（把 desktop 换成你的 profile 名，多数情况就是它）',
      linkFreeegg: 'freeegg.top',
      linkPencil: 'pencilai',
      linkYangmao: 'yangmao.ai',
      hide: '隐藏这个平台',
      hideShort: '隐藏',
      hiddenLabel: '已隐藏：',
      showAgain: '点一下恢复显示',
      freeegg: 'freeegg.top',
      claimed: '领取成功',
      claimFailed: '领取失败',
      noCheckinApi: '无签到接口',
      onceOnly: '一次性奖励',
      readFailed: '读取失败',
      unknown: '—',
      back: '返回对话',
      orderHint: '拖动可排序',
    }
    const EN = {
      tabLabel: 'Credits',
      title: 'Credits & check-in',
      subtitle: 'Remaining credits and daily check-in for every freebie platform on this machine',
      refreshAll: 'Refresh all',
      starRepo: '★ Star',
      starHint: 'Star this plugin on GitHub',
      refreshOne: 'Refresh',
      refreshing: 'Refreshing…',
      claim: 'Check in',
      claiming: 'Claiming…',
      collapse: 'Collapse',
      expand: 'Expand',
      interval: 'Refresh interval',
      manual: 'Manual',
      lastUpdated: 'Updated',
      expiry: 'Expires',
      neverUpdated: 'Not read yet',
      noAccount: 'No account',
      noAccountBindPrefix: 'No account — bind one in the',
      noAccountBindSuffix: 'plugin settings',
      noAccountMobileclaw: 'No account — launch and sign in to the MobileClaw app first',
      creditUnit: 'credits',
      accountsUnit: 'accounts',
      totalCredit: 'Total remaining',
      checkedIn: 'Checked in',
      todayArrived: 'Arrived today',
      notArrived: 'not yet',
      linkPinHint: 'Remembers the balance when opened — refresh after claiming to confirm',
      pendingEvidence: 'Pending',
      noBaselineNotice: 'Building the baseline: this is the first reading today, comparison starts tomorrow',
      notCheckedIn: 'Not yet',
      pendingRefresh: 'Pending refresh',
      actionRequired: 'Needs app activation',
      alreadyClaimed: 'Already claimed',
      noIncrease: 'No credit increase',
      claimDelayed: 'Delayed',
      history: 'Recent',
      currentOnly: 'Only the account marked "in use" can check in here',
      autoTag: 'auto',
      openWeb: 'Open web page',
      autoDaily: 'Granted daily · expires 24:00 today',
      autoGranted: 'Granted automatically',
      autoPending: 'Not granted automatically',
      linkGranted: 'Granted',
      linkPending: 'Not granted',
      todayMove: 'today',
      autoAppLaunch: 'Granted daily · needs the app launched each day',
      expiresToday: ' (expires today)',
      valid7d: ' (valid 7 days)',
      streak: 'streak',
      dayUnit: 'd',
      needLogin: 'Needs login',
      newsLabel: 'Cyber Egg info',
      newsNote: 'Not verified — check before you trust it',
      expiryTitle: 'Expiring soon',
      expiryNone: 'none',
      expiry3: 'in 3d',
      expiryNearest: 'Nearest expiry (outside 3 days, reference only)',
      nearestExpiryOnly: 'amount unknown',
      expiryShow: 'Show detail',
      expiryHide: 'Hide',
      expiringCycle: 'written off at cycle end',
      permanentPool: 'permanent',
      expiringPool: 'non-permanent',
      cycleExpiringPool: 'expires this cycle',
      detail: 'Detail',
      detailHint: 'Open the official credit detail page',
      noteLoomy: 'daily pool 5000 · resets to 5000 on each login',
      noteMinimax: 'check-in 400/day · 1000 on streak days · valid 1 month',
      noteLingxi: 'check-in points · expiry unverified · not thoroughly tested',
      noteWorkbuddy: 'check-in 100/day · valid 30 days',
      noteWorkbuddyGlobal: 'monthly 100-credit pack · refreshes monthly',
      noteTrae: 'check-in 100/day · valid 30 days',
      noteTraeGlobal: 'free tier · billed in USD · no credit pool; see trae.ai for details',
      notSupported: 'n/a',
      noteQoder: 'claim 100 daily · ~30 days (declared by the pack, not verified per claim)',
      noteQoderCn: 'Vendor withdrew the daily 100-credit login reward here · packs only (~30 days, not verified per claim)',
      noteQoderGlobal: 'Vendor withdrew the daily login reward here · packs only (~30 days, not verified per claim)',
      qoderCanceled: 'The vendor withdrew this check-in reward',
      noteCodearts: 'check-in 50/day · credits valid for the day (1 day) · 30-day plan cycle written off at cycle end · vendor terms win if they change the rules',
      codeartsExpired: 'Huawei Cloud credentials expired (access token lasts 2 hours); keep-alive renews it — wait a moment or sign in again in the CodeArts card',
      codeartsExpiredNoKeeper: 'Huawei Cloud credentials expired and keep-alive is off (renews every 2 hours) — sign in again in the CodeArts card',
      noteMobileclaw: 'daily token gift 1M/day · valid 30 days · not thoroughly tested',
      noteTeleagent: 'Telecom AI TeleAgent · 100 credits per daily check-in (amount from upstream)',
      noteDoubao: 'Package credits + bonus credits (check in for 200/day, doubled on Mondays, office tasks +100, each valid 30 days) · check-in happens in the Doubao app; the button opens it',
      openApp: 'Open Doubao',
      openAppHint: 'Opens the Doubao desktop app on this machine (check-in happens there)',
      noteRaccoon: 'daily 300 (claim on the web page) · valid 7 days',
      missingTitle: 'Not installed:',
      missingBody: 'These rows read through that plugin — install it to see numbers:',
      missingRepo: 'Repository',
      missingProfileHint: '(replace desktop with your profile name if different)',
      linkFreeegg: 'freeegg.top',
      linkPencil: 'pencilai',
      linkYangmao: 'yangmao.ai',
      hide: 'Hide this platform',
      hideShort: 'hide',
      hiddenLabel: 'Hidden:',
      showAgain: 'Click to show again',
      freeegg: 'freeegg.top',
      claimed: 'Claimed',
      claimFailed: 'Claim failed',
      noCheckinApi: 'No check-in API',
      onceOnly: 'One-time reward',
      readFailed: 'Read failed',
      unknown: '—',
      back: 'Back to chat',
      orderHint: 'Drag to reorder',
    }

    /** Platforms in default display order (most productive freebies first). */
    const PLATFORM_SEED = [
      // Loomy's 5000/day lands by itself (channel-pack claims it), so it is an
      // automatic grant, not something to press. Same evidence rule as any other
      // grant: only a real balance move today counts as delivered.
      { id: 'loomy', label: 'Loomy', provider: 'loomy', kind: 'pack', needs: 'dsh-our-free-model', claim: 'auto', dailyQuota: 5000, dailyNote: 'expiresToday', dailyResetDaily: true, detailUrl: 'https://loomy.xunfei.cn', note: 'noteLoomy' },
      { id: 'workbuddy', label: 'WorkBuddy', kind: 'http', needs: 'dsh-connect-workbuddy', region: 'cn', detailUrl: 'https://www.workbuddy.cn/profile/plans-usage', note: 'noteWorkbuddy' },
      { id: 'workbuddyglobal', label: 'WorkBuddy 国际服', kind: 'http', needs: 'dsh-connect-workbuddy', region: 'global', detailUrl: 'https://www.workbuddy.ai', note: 'noteWorkbuddyGlobal', defaultHidden: true },
      { id: 'codearts', label: 'CodeArts (华为云)', kind: 'http', needs: 'dsh-codearts', detailUrl: 'https://codearts.huaweicloud.com/portal/settings/personal-usage?locale=zh-cn', note: 'noteCodearts' },
      { id: 'qodercn', label: 'Qoder 中国', provider: 'qodercn', kind: 'pack', needs: 'dsh-our-free-model', refreshHourUtc8: 10, detailUrl: 'https://qoder.cn/account/usage', note: 'noteQoderCn' },
      // 2026-11-19 实测 + 2026-11-20 用户确认：国际服的每日登录奖励已被官方下线
      // （活动列表里没有 CLAIM_BENEFIT，`addOnQuota.used` 长期为 0，−100 是过期不是消耗）。
      // 这行默认隐藏，但不删：入口还在「已隐藏」里，官方哪天恢复，取消隐藏即可。
      { id: 'qoder', label: 'Qoder 国际服', provider: 'qoder', kind: 'pack', needs: 'dsh-our-free-model', refreshHourUtc8: 10, detailUrl: 'https://qoder.com/account/usage', note: 'noteQoderGlobal', defaultHidden: true },
      { id: 'raccoon', label: 'Raccoon (商汤)', provider: 'raccoon', kind: 'pack', needs: 'dsh-our-free-model', claim: 'link', link: 'https://xiaohuanxiong.com/work/home', dailyQuota: 300, dailyNote: 'valid7d', dailyValidDays: 7, detailUrl: 'https://xiaohuanxiong.com/work/home', note: 'noteRaccoon' },
      { id: 'trae', label: 'Trae (CN)', kind: 'trae', needs: 'dsh-connect-trae', region: 'cn', detailUrl: 'https://www.trae.cn', note: 'noteTrae' },
      { id: 'trae-global', label: 'Trae 国际版', kind: 'trae', needs: 'dsh-connect-trae', region: 'ai', detailUrl: 'https://www.trae.ai', note: 'noteTraeGlobal', defaultHidden: true, claim: 'none' },
      { id: 'minimax', label: 'MiniMax Code', provider: 'minimax', kind: 'pack', needs: 'dsh-our-free-model', detailUrl: 'https://agent.minimax.cn', note: 'noteMinimax' },
      { id: 'lingxi', label: 'WPS 灵犀', kind: 'lingxi', detailUrl: 'https://lingxi.wps.cn', note: 'noteLingxi', defaultHidden: true },
      { id: 'mobileclaw', label: 'MobileClaw (中国移动)', kind: 'mobileclaw', claim: 'auto', autoNote: 'autoAppLaunch', note: 'noteMobileclaw', defaultHidden: true },
      { id: 'teleagent', label: 'TeleAgent (天翼 AI)', kind: 'teleagent', needs: 'dsh-connect-teleagent', detailUrl: 'https://agent.teleai.com.cn/super', note: 'noteTeleagent' },
      // 豆包：额度按窗口滚动（5 小时 / 周 / 活动赠送），没有「每日签到」这回事，
      // 所以 claim 是 'none'——不渲染签到按钮、也不计入「今日签到」的分母。
      // 它给的也不是积分绝对值，而是窗口剩余百分比，见 readDoubao 的注释。
      { id: 'doubao', label: '豆包', kind: 'doubao', needs: 'dsh-connect-doubao', claim: 'app', appKey: 'doubao', detailUrl: 'https://www.doubao.com', note: 'noteDoubao' },
    ]

    /**
     * Rows that start hidden. The seed is the single source of truth: a platform
     * a user rarely opens should not cost them a row on every single visit, but
     * it must stay one click away (`已隐藏：…` at the bottom restores it).
     */
    const DEFAULT_HIDDEN = {}
    for (const seed of PLATFORM_SEED) {
      if (seed.defaultHidden === true) DEFAULT_HIDDEN[seed.id] = true
    }

    const INTERVALS = [
      { ms: 15 * 60000, label: '15m' },
      { ms: 30 * 60000, label: '30m' },
      { ms: HOUR, label: '1h' },
      { ms: 2 * HOUR, label: '2h' },
      { ms: 4 * HOUR, label: '4h' },
      { ms: 6 * HOUR, label: '6h' },
      { ms: 0, label: 'manual' },
    ]
    const DEFAULT_INTERVAL = 2 * HOUR

    /** Third-party plugins this panel reads through. A 404 from their route means
     * "not installed", which is a different answer from "installed but broken" —
     * the two must never be reported with the same sentence. */
    const DEPENDENCIES = {
      'dsh-our-free-model': {
        repo: 'https://github.com/Ebony-Vinyl/dsh-our-free-model',
        install: 'dsh plugin --profile desktop add github:Ebony-Vinyl/dsh-our-free-model',
      },
      'dsh-connect-workbuddy': {
        repo: 'https://github.com/dingminhua/dsh-connect-workbuddy',
        install: 'dsh plugin --profile desktop add github:dingminhua/dsh-connect-workbuddy',
      },
      'dsh-connect-teleagent': {
        repo: 'https://github.com/alvinhuang0509-design/dsh-connect-teleagent',
        install: 'dsh plugin --profile desktop add dsh-connect-teleagent',
      },
      'dsh-codearts': {
        repo: 'https://github.com/elegant01/dsh-codearts',
        install: 'dsh plugin --profile desktop add github:elegant01/dsh-codearts',
      },
      'dsh-connect-trae': {
        repo: 'https://github.com/dingminhua/dsh-connect-trae',
        install: 'dsh plugin --profile desktop add github:dingminhua/dsh-connect-trae',
      },
      'dsh-connect-doubao': {
        repo: 'https://github.com/Wahwayhale/dsh-connect-doubao',
        install: 'dsh plugin --profile desktop add dsh-connect-doubao',
      },
    }

    // ── preferences ───────────────────────────────────────────────────────
    /**
     * Bumped whenever the seed changes shape (a row added, the default order
     * rearranged). A stored `order` from an older shape cannot name a row that
     * did not exist yet — appending it would silently bury the new platform at
     * the bottom, which is exactly where nobody looks. On a bump the default
     * order wins; the user's own collapse, interval and hide choices are kept.
     */
    const PREFS_VERSION = 2

    function freshPrefs() {
      return {
        version: PREFS_VERSION,
        order: PLATFORM_SEED.map((p) => p.id),
        collapsed: {},
        intervals: {},
        hidden: { ...DEFAULT_HIDDEN },
      }
    }

    /**
     * Normalise a stored preferences document against the current seed shape.
     * Used both for `localStorage` and for the Host store, so a document written
     * by an older build never buries a newly added row at the bottom.
     */
    function normalizePrefs(parsed) {
      const base = freshPrefs()
      if (!parsed || typeof parsed !== 'object') return base
      const known = new Set(base.order)
      const collapsed = parsed.collapsed && typeof parsed.collapsed === 'object' ? parsed.collapsed : {}
      const intervals = parsed.intervals && typeof parsed.intervals === 'object' ? parsed.intervals : {}
      const hidden = parsed.hidden && typeof parsed.hidden === 'object' ? parsed.hidden : {}
      let order = base.order
      if (Number(parsed.version) === PREFS_VERSION && Array.isArray(parsed.order)) {
        order = parsed.order.filter((id) => known.has(id))
        // A row added without a version bump still must not vanish.
        for (const id of base.order) if (!order.includes(id)) order.push(id)
      }
      // Defaults are a floor, never an override: an explicit choice the user
      // made (including `false`) wins over `defaultHidden`.
      return { version: PREFS_VERSION, order, collapsed, intervals, hidden: { ...base.hidden, ...hidden } }
    }

    function loadPrefs() {
      try {
        const raw = window.localStorage.getItem(STORE_KEY) || window.localStorage.getItem(LEGACY_STORE_KEY)
        if (!raw) return freshPrefs()
        return normalizePrefs(JSON.parse(raw))
      } catch {
        return freshPrefs()
      }
    }

    const STORE_ROUTE = '/plugins/dsh-cyberegg/store'

    let storePatch = null
    let storeFlush = null
    let storeChain = Promise.resolve()

    /**
     * Mirror one slice into the Host store, coalesced.
     *
     * A single refresh posts twice (balance history + raw diagnostic) and "refresh
     * all" does that for every visible platform — eighteen read-modify-write cycles
     * against one file, several of them overlapping. They are merged here and sent
     * one at a time, so the Host never has to reconcile concurrent writers.
     */
    function persistToHost(patch) {
      if (!patch || typeof patch !== 'object') return
      const next = storePatch || {}
      for (const key of Object.keys(patch)) {
        // `raw` is keyed per platform: merge, never replace, or one platform's
        // payload would erase the others collected in the same window.
        if (key === 'raw' && patch.raw && typeof patch.raw === 'object') {
          next.raw = { ...(next.raw || {}), ...patch.raw }
        } else {
          next[key] = patch[key]
        }
      }
      storePatch = next
      if (storeFlush !== null) return
      storeFlush = setTimeout(() => {
        storeFlush = null
        const sending = storePatch
        storePatch = null
        if (!sending) return
        storeChain = storeChain
          .then(() => httpPost(STORE_ROUTE, sending))
          .catch(() => {
            /* a failed mirror must never break the panel */
          })
      }, 150)
    }

    function savePrefs(prefs) {
      try {
        window.localStorage.setItem(STORE_KEY, JSON.stringify(prefs))
      } catch {
        /* storage is optional; the dashboard still works without it */
      }
      persistToHost({ prefs })
    }

    /**
     * Today's check-in ledger.
     *
     * `credits.claimAll` answers with per-account outcomes, but nothing writes
     * today's success into `auto-checkin.json` (that file belongs to the
     * automatic run), and `credits.status` only exists for MiniMax. So a claim
     * made from this panel would leave the row saying "not checked in" while
     * the upstream account was already credited. The ledger is that missing
     * evidence: date-scoped, per account, cleared when the day rolls over.
     */
    const LEDGER_KEY = 'dsh-credit-dashboard/ledger/v2'
    function loadLedger() {
      try {
        const raw = window.localStorage.getItem(LEDGER_KEY)
        if (!raw) return { date: '', rows: {} }
        const parsed = JSON.parse(raw)
        if (!parsed || parsed.date !== todayKey()) return { date: '', rows: {} }
        return { date: parsed.date, rows: parsed.rows && typeof parsed.rows === 'object' ? parsed.rows : {} }
      } catch {
        return { date: '', rows: {} }
      }
    }
    function saveLedger(ledger) {
      try {
        window.localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger))
      } catch {
        /* storage is optional */
      }
      persistToHost({ ledger })
    }
    function describeClaim(payload) {
      if (!payload || typeof payload !== 'object') return 'claimed'
      if (payload.alreadyCheckedIn === true) return 'already-claimed'
      if (payload.claimed === true) return 'claimed'
      if (payload.claimedToday === true || payload.already === true) return 'already-claimed'
      if (typeof payload.error === 'string' && payload.error.length > 0) return payload.error
      if (typeof payload.message === 'string' && payload.message.length > 0) return payload.message
      return 'claimed'
    }

    /**
     * Two-day credit history per platform.
     *
     * Every successful read records today's total; the panel shows the last two
     * days side by side with the day-over-day delta, which is the only way to
     * check afterwards whether a check-in really landed.
     */
    const HISTORY_KEY = 'dsh-credit-dashboard/history/v1'
    function loadHistory() {
      try {
        const raw = window.localStorage.getItem(HISTORY_KEY)
        if (!raw) return {}
        const parsed = JSON.parse(raw)
        return parsed && typeof parsed === 'object' ? parsed : {}
      } catch {
        return {}
      }
    }
    function saveHistory(history) {
      try {
        window.localStorage.setItem(HISTORY_KEY, JSON.stringify(history))
      } catch {
        /* storage is optional */
      }
      persistToHost({ history })
    }

    /** The ledger row for one account, only when it belongs to today. */
    function ledgerEntryOf(ledger, platformId, accountId) {
      if (!ledger || ledger.date !== todayKey()) return undefined
      const rows = ledger.rows || {}
      return rows[platformId + '|' + accountId]
    }

    /**
     * Today's credit move for one account — the **only** evidence this panel
     * accepts as proof that a daily grant actually landed.
     *
     * Two sources, both about the balance, never about an upstream "ok":
     *
     *  1. the claim ledger, which stores the before/after difference measured
     *     around a manual claim made here (hard evidence, same run);
     *  2. the daily snapshot history, comparing today's total against the last
     *     recorded day — this is what catches grants made on the website, or by
     *     vendors that hand out credit on their own.
     *
     * `delta === undefined` means "no baseline", which is a different answer from
     * `0`. A row must not claim "no change" when nobody was watching.
     */
    function dailyMoveOf(history, platformId, ledger, accountId) {
      const local = ledgerEntryOf(ledger, platformId, accountId)
      const ledgerDelta = local && typeof local.delta === 'number' ? local.delta : undefined
      const entries = (history && history[platformId]) || []
      const today = todayKey()
      let todayEntry = null
      let previousEntry = null
      for (const entry of entries) {
        if (!entry || typeof entry.total !== 'number') continue
        if (entry.date === today) todayEntry = entry
        else previousEntry = entry
      }
      // The baseline is "the lowest the balance was today, before any grant".
      //
      // The last reading from an earlier day is *usually* that value — it is the
      // observation closest to midnight. But it stops being true the moment a pack
      // expires across midnight: yesterday's total still contained those credits,
      // and by this morning they are gone. Raccoon does exactly this (2026-12-04:
      // 昨天 total 9974 含一笔今天到期的 300 → 今天 first 9674 → 新发 300 → 9974).
      // Comparing today's peak against yesterday's total then reports 0, and a day
      // that really paid out looks like nothing happened.
      //
      // So take the lower of the two: yesterday's total and today's own first
      // reading. Whichever is smaller is a balance that definitely did not yet
      // include today's grant, which is exactly what a baseline has to be.
      // (Today's first reading alone is still not enough — if the panel is opened
      // after the claim, that reading already contains it. The min keeps yesterday's
      // number in play for that case.)
      let historyDelta
      if (todayEntry) {
        const baseline = previousEntry && typeof previousEntry.total === 'number'
          ? (typeof todayEntry.first === 'number'
            ? Math.min(previousEntry.total, todayEntry.first)
            : previousEntry.total)
          : (typeof todayEntry.first === 'number' ? todayEntry.first : undefined)
        if (typeof baseline === 'number') {
          // `peak` is the highest reading of today, so "it went up and was spent
          // again" still counts as arrived.
          const peak = typeof todayEntry.max === 'number' ? todayEntry.max : todayEntry.total
          historyDelta = peak - baseline
        }
      }
      // Both sources can be right at once and the larger one is the fuller answer:
      // the ledger only knows the claims this panel performed (one +100), while the
      // snapshot also sees a claim made in the vendor's own client. Reporting the
      // ledger alone would hide the rest.
      if (ledgerDelta !== undefined && historyDelta !== undefined) {
        // A positive reading from either side wins; when neither is positive the
        // snapshot is the richer answer — `Math.max(0, -100)` would report "flat"
        // for a day that actually shrank by 100.
        const delta = (ledgerDelta > 0 || historyDelta > 0)
          ? Math.max(ledgerDelta, historyDelta)
          : historyDelta
        return { delta, net: historyDelta, source: 'both' }
      }
      if (ledgerDelta !== undefined) return { delta: ledgerDelta, source: 'ledger' }
      if (historyDelta !== undefined) {
        return { delta: historyDelta, net: historyDelta, source: 'history' }
      }
      return { delta: undefined, source: '' }
    }

    /** Provider-level check-in verdict taken from today's auto-check-in sentence. */
    function providerCheckOf(seed, auto) {
      if (!seed || !seed.provider) return null
      const today = todayKey()
      const channelState = auto && auto.lastDate === today
        ? ((auto.channels || []).find((entry) => entry.provider === seed.provider) || null)
        : null
      if (channelState) {
        const parsed = parseChannelText(channelState.text)
        return parsed ? (parsed.applicable ? parsed.checked : null) : null
      }
      // `auto` exists but today's run has not happened yet: that is "unknown", not
      // "not granted". Reporting `false` here made a fresh install — where the
      // channel-pack file is yesterday's or absent — claim every pack row was
      // skipped today.
      return auto && auto.lastDate === today ? false : null
    }

    /**
     * One account's "done today" verdict — the single source both the row badge
     * and the header counters read, so they can never disagree.
     *
     * Two kinds of evidence are accepted:
     *
     *  1. the balance really moved today (`dailyMoveOf` — ledger delta or the
     *     daily snapshot difference);
     *  2. upstream says today's grant already happened: its own status field
     *     (`checkedIn`), the channel's own sentence ("1 个 +400积分" / "今天已领"),
     *     or a claim call that answered "already claimed".
     *
     * What is still NOT evidence: "the daily pack still has credit left". A
     * 7-day pack carries yesterday's grant, which is why Raccoon used to show
     * 今日已发放 for days on end while the channel had no check-in at all.
     */
    /**
     * Whether what we saw about today is **strong enough to conclude anything**.
     *
     * A flat or falling net balance is NOT such evidence. Between two readings a
     * day can gain 100 and lose 100 again — the daily pack expires while a new one
     * lands (Qoder keeps N days of them, each worth a day's grant) — and the total
     * comes back unchanged. Raccoon's week of packs behaves the same way. Treating
     * "net 0" as "nothing arrived" asserts a fact nobody observed, so it is
     * excluded here and the row falls back to 待确认.
     *
     * A real increase, an inferred grant date, a claim this panel performed, or an
     * explicit upstream verdict all stay: each of those is a positive observation,
     * not an arithmetic coincidence.
     */
    function hasEvidenceOf(row, seed, ledger, history, auto) {
      const move = dailyMoveOf(history, seed.id, ledger, row.accountId)
      if (typeof move.delta === 'number' && move.delta > 0) return true
      // A daily pack granted six days ago is still a live daily pack, but it says
      // nothing about today. Counting its mere existence as evidence made the row
      // read 「未到账」 on every day the vendor still had an old pack alive — the
      // mirror image of the bug that once made Raccoon claim 今日已发放 for a week.
      // Only a pack whose inferred grant date *is* today counts.
      if (typeof row.dailyGrantedMs === 'number' && dayKeyOf(row.dailyGrantedMs) === todayKey()) return true
      // Only a claim that actually landed (or was answered "already claimed")
      // counts. A ledger row with `inactive`/`failed` records that the vendor gave
      // us nothing to claim — it says nothing about whether a grant arrived by some
      // other route, and treating it as proof is how "no campaign here" became
      // "did not arrive".
      const local = ledgerEntryOf(ledger, seed.id, row.accountId)
      if (local && (local.outcome === 'claimed' || local.outcome === 'already-claimed')) return true
      if (row.statusKnown && row.checkedIn !== undefined) return true
      if (providerCheckOf(seed, auto) !== null) return true
      return false
    }

    function isRowDone(row, seed, ledger, history, auto) {
      const move = dailyMoveOf(history, seed.id, ledger, row.accountId)
      if (typeof move.delta === 'number' && move.delta > 0) return true
      // Evidence 1b: the daily pack itself says it was handed out today. This is
      // the only source that works on the first run of a fresh install, after the
      // baseline was wiped, or when the claim happened on the vendor's website.
      if (typeof row.dailyGrantedMs === 'number' && dayKeyOf(row.dailyGrantedMs) === todayKey()) return true
      const local = ledgerEntryOf(ledger, seed.id, row.accountId)
      if (local && local.outcome === 'already-claimed') return true
      if (row.statusKnown && row.checkedIn === true) return true
      if (providerCheckOf(seed, auto) === true) return true
      return false
    }

    // ── transport ─────────────────────────────────────────────────────────
    function rpcId() {
      return 'cd-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
    }
    async function packRpc(method, payload, timeoutMs) {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs || 90000)
      try {
        const response = await fetch('/api/channel-pack', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            type: 'client-request',
            rpcId: rpcId(),
            method: 'channel-pack',
            payload: { method, payload },
          }),
          signal: controller.signal,
        })
        if (!response.ok) throw new Error('HTTP ' + response.status)
        const envelope = await response.json()
        const result = envelope && envelope.result
        if (result && result.ok === true) return result.value
        const error = (result && result.error) || {}
        throw new Error(error.message || error.code || 'package-rpc-failed')
      } finally {
        clearTimeout(timer)
      }
    }
    /**
     * fetch with our own deadline. Every routed read goes through here: a route
     * that never settles would otherwise hold the serial queue for minutes
     * (the browser's default), which reads to the user as a dead panel.
     */
    async function fetchWithDeadline(url, init) {
      try {
        return await fetch(url, { ...init, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
      } catch (error) {
        if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
          throw new Error('timeout after ' + HTTP_TIMEOUT_MS + 'ms')
        }
        throw error
      }
    }

    /**
     * TeleAgent RPC. That plugin registers `/api/teleagent-connect` through the
     * host's `connection.fetch` service instead of a `/plugins/` route, so this
     * is the only door to its data. Envelope and reply are the same shape the
     * channel-pack RPC uses: `{type:'client-request', method, payload:{method,
     * payload}}` in, `{result:{ok, value|error}}` out.
     */
    async function teleagentRpc(method, payload) {
      const response = await fetchWithDeadline('/api/teleagent-connect', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: rpcId(),
          method: 'teleagent-connect',
          payload: { method, payload: payload || {} },
        }),
      })
      if (response.status === 404) {
        const missing = new Error('HTTP 404')
        missing.missingDependency = 'dsh-connect-teleagent'
        throw missing
      }
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const envelope = await response.json()
      const result = envelope && envelope.result
      if (result && result.ok === true) return result.value
      const error = (result && result.error) || {}
      throw new Error(error.message || error.code || 'teleagent-rpc-failed')
    }

    async function httpGet(url) {
      const response = await fetchWithDeadline(url, { headers: { Accept: 'application/json' } })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return response.json()
    }
    async function httpPost(url, body) {
      const response = await fetchWithDeadline(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body || {}),
      })
      let payload = null
      try { payload = await response.json() } catch { /* empty body is fine */ }
      if (!response.ok) throw new Error('HTTP ' + response.status)
      return payload
    }

    // ── shaping ───────────────────────────────────────────────────────────
    function num(value) {
      return typeof value === 'number' && isFinite(value) ? value : undefined
    }
    function firstNum() {
      for (let i = 0; i < arguments.length; i++) {
        const value = num(arguments[i])
        if (value !== undefined) return value
      }
      return undefined
    }
    /**
     * A package's expiry as epoch ms. channel-pack ships three shapes:
     * `deductionEndTime` (Trae, ms), `expiredTime` (Qoder/Loomy, ISO string),
     * `cycleEndTime` (string). Empty strings mean "no expiry".
     */
    /**
     * A package's expiry as epoch ms. channel-pack ships three shapes:
     * `deductionEndTime` (Trae, ms), `expiredTime` (Qoder/Loomy, ISO string),
     * `cycleEndTime` (string). Empty strings mean "no expiry".
     *
     * Sentinels are dropped: Qoder's usage document answers `expiresAt:
     * 253402214400000` (= 9999-12-31) to mean "never", and printing that as an
     * expiry date would be worse than printing nothing.
     */
    const MAX_PLAUSIBLE_EXPIRY_MS = Date.UTC(2100, 0, 1)
    function packageExpiryMs(entry) {
      const direct = firstNum(entry.deductionEndTime, entry.expireAt, entry.expiresAtMs)
      if (direct !== undefined) {
        return direct > 0 && direct < MAX_PLAUSIBLE_EXPIRY_MS ? direct : undefined
      }
      for (const field of [entry.expiredTime, entry.cycleEndTime, entry.expiresAt, entry.expireAtTime]) {
        if (typeof field !== 'string' || field.trim().length === 0) continue
        const parsed = Date.parse(field)
        if (Number.isFinite(parsed) && parsed > 0 && parsed < MAX_PLAUSIBLE_EXPIRY_MS) return parsed
      }
      return undefined
    }
    /** Balance snapshot → { total, packages[] } no matter which platform made it. */
    /**
     * When today's daily grant was handed out, inferred from the packs themselves.
     *
     * Vendors stamp the expiry on the daily pack, which makes the grant date
     * recoverable without any stored history:
     *
     *  - a pack that dies at 24:00 (`dailyResetDaily`) can only be today's — the
     *    one from yesterday would already be gone;
     *  - a pack valid for N days (`dailyValidDays`) was granted N days before it
     *    expires, so `expireMs - N` is the grant moment.
     *
     * Takes **all** daily packs and returns the **latest** grant, not the first
     * one found: Raccoon keeps 7 days of them side by side (11-18, 11-17, 11-16 …
     * all still valid at once), so "the first daily pack in the array" is
     * whichever order the vendor happens to serialise — and picking the oldest
     * makes today's grant look like it happened six days ago.
     */
    function dailyGrantOf(seed, dailies) {
      const list = Array.isArray(dailies) ? dailies : []
      const now = Date.now()
      let latest
      for (const daily of list) {
        if (!daily || typeof daily.expireMs !== 'number') continue
        let granted
        if (seed && seed.dailyResetDaily === true) {
          granted = daily.expireMs > now ? now : undefined
        } else {
          const days = firstNum(seed && seed.dailyValidDays)
          if (days === undefined || days <= 0) continue
          // "Valid until 11-24 24:00" and "until 11-25 00:00" are the same instant,
          // but a vendor may serialise either. Both readings are computed and the
          // latest one that is not in the future wins — that resolves the boundary
          // without guessing which convention this vendor uses.
          //
          // A reading that lands later *today* counts too: a pack expiring
          // 12-02 00:00 minus 7 days is 11-26 00:00, but the same pack serialised
          // as 12-01 23:59 minus 7 days is 11-24 23:59, and its "+1 day" twin is
          // 11-25 23:59 — still earlier than midnight tonight. Filtering on
          // `<= now` threw that twin away whenever the panel happened to run in
          // the morning, so today's grant was dated to yesterday and the row
          // reported "not arrived" on a day it had already been paid.
          const candidates = [
            daily.expireMs - days * DAY_MS,
            daily.expireMs + DAY_MS - days * DAY_MS,
          ].filter((ms) => ms <= now || dayKeyOf(ms) === todayKey())
          if (candidates.length === 0) continue
          granted = Math.max(...candidates)
        }
        if (granted === undefined) continue
        if (latest === undefined || granted > latest) latest = granted
      }
      return latest
    }

    function shapeBalance(balance, extra) {
      if (balance === null || balance === undefined) {
        const fallback = extra && typeof extra === 'object' ? extra : {}
        const loose = firstNum(fallback.total, fallback.available, fallback.available_points, fallback.credit, fallback.credits)
        return loose === undefined ? null : { total: loose, packages: [] }
      }
      if (typeof balance === 'number') return { total: balance, packages: [] }
      const packages = Array.isArray(balance.packages)
        ? balance.packages
            .map((entry) => ({
              name: typeof entry.name === 'string' ? entry.name : '',
              remaining: firstNum(entry.remaining, entry.amount, entry.total),
              expireMs: packageExpiryMs(entry),
            }))
            .filter((entry) => entry.remaining !== undefined)
        : []
      const total = firstNum(balance.total, balance.available, balance.remaining)
      if (total === undefined && packages.length === 0) return null
      return { total: total === undefined ? packages.reduce((sum, e) => sum + e.remaining, 0) : total, packages }
    }
    /** Walk an unknown payload for per-account credit rows. */
    function digAccounts(payload, hints) {
      if (!payload || typeof payload !== 'object') return []
      const list = []
      const seen = new Set()
      const push = (row) => {
        if (!row || typeof row !== 'object') return
        const name = row.accountName || row.nickname || row.label || row.name || row.email || row.accountId || row.id
        if (typeof name !== 'string' || name.length === 0) return
        const credit = firstNum(
          row.credit, row.credits, row.creditNum, row.remaining, row.available_points,
          row.available, row.points, row.total, row.balance,
        )
        if (credit === undefined && !row.checkin && !row.checkedIn) return
        const key = name + '|' + (credit === undefined ? '' : credit)
        if (seen.has(key)) return
        seen.add(key)
        list.push({
          accountId: typeof row.accountId === 'string' ? row.accountId : typeof row.id === 'string' ? row.id : name,
          nickname: name,
          credit,
          used: firstNum(row.used, row.creditUsed),
          checkedIn: row.checkedIn === true || row.checkin === true || row.todayCheckedIn === true,
        })
      }
      const queues = [payload]
      let guard = 0
      while (queues.length > 0 && guard < 400) {
        guard++
        const node = queues.shift()
        if (Array.isArray(node)) { for (const item of node) queues.push(item); continue }
        if (!node || typeof node !== 'object') continue
        const looksLikeRow =
          'accountId' in node || 'accountName' in node || 'nickname' in node ||
          'credit' in node || 'credits' in node || 'remaining' in node || 'available_points' in node
        if (looksLikeRow) push(node)
        for (const key of Object.keys(node)) {
          const child = node[key]
          if (child && typeof child === 'object') queues.push(child)
        }
      }
      return list
    }

    // ── platform readers ──────────────────────────────────────────────────
    function qoderBeforeRefresh(platform) {
      if (!platform.refreshHourUtc8) return false
      const shifted = new Date(Date.now() + 8 * HOUR)
      return shifted.getUTCHours() < platform.refreshHourUtc8
    }

    /** Today's date key in UTC+8, the clock every channel bills on. */
    function dayKeyOf(ms) {
      const shifted = new Date(ms + 8 * HOUR)
      return shifted.toISOString().slice(0, 10)
    }
    function todayKey() {
      return dayKeyOf(Date.now())
    }

    /**
     * `auto-checkin.json` gives one Chinese sentence per channel, not an enum
     * (see the channel-pack text table). This maps that sentence back to
     * "did this channel complete today's check-in", which is the only
     * provider-level evidence available for every channel except MiniMax.
     */
    function parseChannelText(text) {
      if (typeof text !== 'string' || text.length === 0) return null
      const match = /^(\d+)\s*个/.exec(text)
      const count = match ? Number(match[1]) : undefined
      if (/无签到接口|需手动签到|不支持/.test(text)) {
        return { applicable: false, checked: false, count, text }
      }
      if (/今天已领|已签到|领取成功/.test(text) || /\+\s*\d+\s*积分/.test(text)) {
        return { applicable: true, checked: true, count, text }
      }
      if (/失败|未开启|待领取|未签到/.test(text)) {
        return { applicable: true, checked: false, count, text }
      }
      return { applicable: true, checked: false, count, text }
    }

    async function readPackPlatform(platform) {
      // `credits.status` is implemented for MiniMax only; asking every provider
      // wastes one round trip each and the others just answer "unsupported".
      const wantsStatus = platform.provider === 'minimax'
      const [balanceValue, statusValue] = await Promise.all([
        packRpc('credits.balances', { provider: platform.provider }).catch((error) => ({ __error: String(error.message || error) })),
        wantsStatus
          ? packRpc('credits.status', { provider: platform.provider }).catch(() => null)
          : Promise.resolve(null),
      ])
      const balanceRows = (balanceValue && Array.isArray(balanceValue.accounts)) ? balanceValue.accounts : []
      const statusRows = (statusValue && Array.isArray(statusValue.accounts)) ? statusValue.accounts : []
      const statusById = new Map()
      for (const row of statusRows) statusById.set(row.accountId, row.status)
      const balanceError = balanceValue && balanceValue.__error ? balanceValue.__error : ''
      const accounts = balanceRows.map((row) => {
        const status = statusById.get(row.accountId) || null
        const balance = shapeBalance(row.balance, row.extra)
        // The daily pool is granted upstream (网页端 +300/天, valid until
        // 24:00); channel-pack exposes it only as a named package, never as a
        // claim call, so the panel reports it instead of pretending to claim it.
        // Every "daily" pack, newest expiry first. Raccoon keeps a week of them alive
        // at once, so the row must read the newest one — that is today's grant.
        const dailies = (balance && balance.packages ? balance.packages : [])
          .filter((entry) => typeof entry.name === 'string' && (entry.name.includes('每日') || /daily/i.test(entry.name)))
          .sort((left, right) => (right.expireMs || 0) - (left.expireMs || 0))
        const daily = dailies.length > 0 ? dailies[0] : undefined
        // Nearest still-valid package expiry: Trae/Qoder carry it per package
        // (`deductionEndTime` / `expiredTime`), MiniMax only in its status.
        const nearestFuture = (balance && balance.packages ? balance.packages : [])
          .map((entry) => entry.expireMs)
          .filter((ms) => typeof ms === 'number' && ms > Date.now())
          .sort((left, right) => left - right)[0]
        const statusEnd = status && typeof status.endTime === 'string' && status.endTime.length > 0
          ? String(status.endTime).slice(0, 10)
          : ''
        return {
          accountId: row.accountId,
          nickname: row.nickname || row.accountId,
          credit: balance ? balance.total : undefined,
          packages: balance ? balance.packages : [],
          dailyRemaining: daily ? daily.remaining : undefined,
          // When today's grant was handed out, inferred from the packs themselves —
          // the only way to answer the question on the first run, after a storage
          // reset, or for a claim made in a browser we never watched.
          dailyGrantedMs: dailyGrantOf(platform, dailies),
          expiry: statusEnd || formatDate(nearestFuture),
          checkedIn: status ? status.todayCheckedIn === true : undefined,
          streakDays: status ? firstNum(status.streakDays) : undefined,
          actionRequired: status ? status.actionRequired === true : false,
          active: status ? status.active !== false : true,
          statusKnown: Boolean(status),
          error: row.error || '',
        }
      })
      // A 404 from the panel route means the owning package is not installed at all.
      if (/HTTP 404/.test(balanceError)) {
        return { accounts: [], error: '', missingDependency: 'dsh-our-free-model' }
      }
      // Carry the upstream payload out. These pack platforms have no per-pack detail
      // endpoint to fall back on, so when a row's verdict looks wrong this is the
      // only thing that can answer "what are the packs called, when do they expire".
      return { accounts, error: balanceError, raw: { balance: balanceValue, status: statusValue } }
    }

    /**
     * WorkBuddy: read the plugin's own status document, exactly as its card does.
     *
     * `GET /plugins/dsh-connect-workbuddy/usage?region=<cn|global>` puts the per-account
     * table under `pool.accounts` — NOT under the top-level `accounts`, which
     * carries only id/name/domain. Reading the wrong one is why this row showed
     * nothing. Each pool row has `credits` (number), `nearestExpiryMs`, `current`
     * and `checkedInToday`; the top-level `checkin`/`credits` describe only the
     * account currently in use.
     */
    async function readWorkbuddy(platform) {
      // The plugin runs two provider stacks behind one route; `global` is the
      // international one. Same document shape, different account pool.
      const region = platform.region === 'global' ? 'global' : 'cn'
      const response = await fetchWithDeadline('/plugins/dsh-connect-workbuddy/usage?region=' + region, {
        headers: { Accept: 'application/json' },
      })
      let payload = null
      try { payload = await response.json() } catch { /* non-JSON body */ }
      if (!response.ok) {
        if (response.status === 404) {
          return { accounts: [], error: '', missingDependency: 'dsh-connect-workbuddy', raw: payload }
        }
        return { accounts: [], error: 'HTTP ' + response.status, raw: payload }
      }
      const pool = payload && payload.pool ? payload.pool : null
      const list = Array.isArray(pool && pool.accounts) ? pool.accounts : []
      // `credits.packages` describes the account currently in use only, so its
      // per-pack expiry dates can only be attached to that row.
      const currentCredits = payload && payload.credits ? payload.credits : null
      const currentPackages = currentCredits && Array.isArray(currentCredits.packages)
        ? currentCredits.packages
            .map((entry) => ({
              name: typeof entry.packageName === 'string' ? entry.packageName : '',
              remaining: firstNum(entry.remain),
              expireMs: firstNum(entry.expiresAtMs),
            }))
            .filter((entry) => entry.remaining !== undefined)
        : []
      // The top-level `credits` is the one place the current account's balance is
      // guaranteed to appear. With `pool.enabled: false` — which is how the
      // international side ships by default — the pool row carries no `credits`
      // field at all, so reading the row alone shows "—" for an account that
      // actually holds credits. The row is the primary source; this is the floor.
      const currentTotal = currentCredits ? firstNum(currentCredits.total) : undefined
      // `checkin.active: false` means the region runs no check-in campaign. That
      // is not "not checked in today" — there is nothing to check into, so the
      // honest answer is "unknown"; showing 未签到 would invent a missed day.
      const topCheckin = payload && payload.checkin ? payload.checkin : null
      const topCheckedIn = topCheckin === null || topCheckin.active === false
        ? undefined
        : typeof topCheckin.todayCheckedIn === 'boolean' ? topCheckin.todayCheckedIn : undefined
      const toRow = (row) => {
        const isCurrent = row.current === true
        const checkedIn = typeof row.checkedInToday === 'boolean'
          ? row.checkedInToday
          : (isCurrent ? topCheckedIn : undefined)
        return {
          accountId: String(row.accountId || row.id || row.accountName || 'workbuddy'),
          nickname: String(row.accountName || row.accountId || 'WorkBuddy'),
          credit: typeof row.credits === 'number' ? row.credits : (isCurrent ? currentTotal : undefined),
          packages: isCurrent ? currentPackages : [],
          expiry: formatDate(row.nearestExpiryMs),
          checkedIn,
          actionRequired: false,
          active: true,
          statusKnown: checkedIn !== undefined,
          current: isCurrent,
          error: '',
        }
      }
      const accounts = list.map(toRow)
      // A disabled pool can also leave `pool.accounts` empty while the top-level
      // document is fully populated. Synthesize that one account from it rather
      // than printing "no account" beside a real balance.
      if (accounts.length === 0 && currentCredits) {
        accounts.push(toRow({
          accountId: payload.accountId,
          accountName: payload.accountName,
          current: true,
          credits: currentTotal,
        }))
      }
      // An empty pool is a normal state, not a read failure: the user simply has
      // no account signed in for THIS region (most people have one side only).
      // Reporting "empty payload" as an error made the international row look
      // broken on every machine that never signed into it.
      return { accounts, error: '', raw: payload }
    }

    /**
     * TeleAgent（中国电信天翼 AI 星辰）: read through `dsh-connect-teleagent`.
     *
     * Three verbs, read in two steps on purpose: `status` says whether this
     * machine has a credential at all, and only a signed-in account is worth a
     * balance read. That split is the same lesson the plugin itself learned in
     * 1.0.2 — a failing `credits` call used to take the successful `status`
     * down with it, and "not signed in" was reported as "read failed".
     *
     * Amounts come from upstream: `balance` is a number or `undefined` (never a
     * fabricated 0), and today's check-in state is `checkin.claimed`.
     */
    async function readTeleagent(platform) {
      let status
      try {
        status = await teleagentRpc('status')
      } catch (error) {
        if (error && error.missingDependency) {
          return { accounts: [], error: '', missingDependency: 'dsh-connect-teleagent' }
        }
        return { accounts: [], error: String((error && error.message) || error) }
      }
      const nickname = status && status.nickname ? String(status.nickname) : 'TeleAgent'
      const accountId = status && status.accountId ? String(status.accountId) : 'teleagent'
      if (!status || status.loggedIn !== true || status.expired === true) {
        return {
          accounts: [{
            accountId,
            nickname,
            credit: undefined,
            packages: [],
            expiry: '',
            checkedIn: undefined,
            needLogin: true,
            actionRequired: false,
            active: true,
            statusKnown: false,
            error: status && status.expired === true
              ? 'TeleAgent 凭据已过期：在插件设置里重新粘贴 token'
              : '未登录 TeleAgent：在插件设置里粘贴 token',
          }],
          error: '',
          raw: status,
        }
      }
      const [balance, checkin] = await Promise.all([
        teleagentRpc('credits.balance').catch(() => null),
        teleagentRpc('credits.status').catch(() => null),
      ])
      return {
        accounts: [{
          accountId,
          nickname,
          credit: balance ? firstNum(balance.balance) : undefined,
          packages: [],
          expiry: '',
          checkedIn: checkin ? checkin.claimed === true : undefined,
          actionRequired: false,
          active: true,
          statusKnown: Boolean(checkin),
          current: true,
          error: '',
        }],
        error: '',
        raw: { status, balance, checkin },
      }
    }

    /**
     * CodeArts: same reading order the plugin's own card uses (`rowsOf`).
     *
     * `/api/codearts/status` answers `{ status, accounts, credits, creditsByAccount }`
     * where each `creditsByAccount` entry is `{ id, credits: <snapshot> }` and the
     * snapshot is `{ credits, tokens?, welfare? }` — the credit document is one
     * level deeper than the name suggests. Remaining is `credits.total.remain`,
     * the reset date is `credits.periodEnd`, and "already checked in today" is
     * `welfare.claimedToday` (NOT `claimable`).
     */
    function codeartsRow(accountId, name, entry) {
      const snapshot = entry && entry.credits ? entry.credits : null
      const credits = snapshot && snapshot.credits ? snapshot.credits : null
      const welfare = snapshot && snapshot.welfare ? snapshot.welfare : null
      const remain = credits && credits.total ? firstNum(credits.total.remain) : undefined
      const expiring = credits && credits.total ? firstNum(credits.total.expiring) : undefined
      // Three buckets, not two. `basic` never expires, `bonus` dies with the
      // cycle, and `total.expiring` is the part of that balance the upstream
      // marks as written off on `periodEnd` — a subset of `bonus`, shown on
      // purpose: "how much dies with this cycle" is the number people budget on.
      const pools = []
      for (const part of ['basic', 'bonus']) {
        const bucket = credits && credits[part] ? credits[part] : null
        const value = bucket ? firstNum(bucket.remain) : undefined
        if (typeof value === 'number') pools.push({ key: part, remaining: value })
      }
      const cycleExpiring = credits && credits.total ? firstNum(credits.total.expiring) : undefined
      if (typeof cycleExpiring === 'number' && cycleExpiring > 0) {
        pools.push({ key: 'expiring', remaining: cycleExpiring })
      }
      return {
        accountId: String(accountId),
        nickname: String(name || accountId),
        credit: remain,
        expiring,
        pools,
        packages: [],
        expiry: credits && credits.periodEnd ? String(credits.periodEnd).slice(0, 10) : '',
        checkedIn: welfare ? welfare.claimedToday === true : undefined,
        actionRequired: false,
        active: true,
        statusKnown: Boolean(welfare),
        error: String((entry && entry.creditsError) || ''),
      }
    }

    /**
     * One status read. `force` bypasses the plugin's own 60-second cache.
     */
    async function readCodeartsOnce(force) {
      const url = '/api/codearts/status' + (force === true ? '?force=1' : '')
      const response = await fetchWithDeadline(url, { headers: { Accept: 'application/json' } })
      let payload = null
      try { payload = await response.json() } catch { /* non-JSON body */ }
      if (!response.ok) {
        if (response.status === 404) {
          return { accounts: [], error: '', missingDependency: 'dsh-codearts', raw: payload }
        }
        const why = payload && (payload.error || payload.message) ? String(payload.error || payload.message) : ''
        return { accounts: [], error: 'HTTP ' + response.status + (why ? ' ' + why : ''), raw: payload }
      }
      if (payload && payload.status === 'signed-out') return { accounts: [], error: '', raw: payload }
      // `expired` is not "not logged in": the account is still there, its access
      // token (2 hours) just ran out — and in that shape the payload carries NO
      // `credits` and NO `creditsByAccount`, only `accounts`. Reading it as normal
      // data produces a row with a name and no number: the panel showed a bare
      // "—" with no reason given, which is exactly what got reported as "signed in
      // but nothing shows". Say what happened and what to do instead.
      if (payload && payload.status === 'expired') {
        const keeperAlive = payload.keeper && payload.keeper.alive === true
        const errorKey = keeperAlive ? 'codeartsExpired' : 'codeartsExpiredNoKeeper'
        const rows = Array.isArray(payload.accounts) ? payload.accounts : []
        const accounts = rows.map((account) => ({
          accountId: String((account && account.id) || 'codearts'),
          nickname: String((account && (account.label || account.userName)) || (account && account.id) || 'CodeArts'),
          credit: undefined,
          expiring: undefined,
          pools: [],
          packages: [],
          expiry: '',
          checkedIn: undefined,
          actionRequired: false,
          // `needLogin` does double duty here and both halves are right for an
          // expired token: the badge says "needs sign-in" instead of a vague
          // "unknown", and the row's check-in button greys out because a claim
          // cannot succeed on a credential that is not signable any more.
          needLogin: true,
          active: true,
          statusKnown: false,
          error: '',
          errorKey,
        }))
        return { accounts, error: '', raw: payload }
      }
      const list = Array.isArray(payload && payload.accounts) ? payload.accounts : []
      const byId = new Map(
        (Array.isArray(payload && payload.creditsByAccount) ? payload.creditsByAccount : [])
          .map((entry) => [entry && entry.id, entry]),
      )
      const accounts = []
      for (const account of list) {
        const id = account && account.id
        const name = (account && (account.label || account.userName)) || id
        const entry = byId.get(id)
          || (byId.size === 0 && list.length === 1
            ? { id, credits: payload.credits, creditsError: payload.creditsError }
            : null)
        if (!entry) continue
        accounts.push(codeartsRow(id, name, entry))
      }
      if (accounts.length === 0 && payload && payload.credits) {
        const label = payload.label || 'CodeArts'
        accounts.push(codeartsRow(label, label, { id: label, credits: payload.credits, creditsError: payload.creditsError }))
      }
      const error = accounts.length === 0
        ? (payload && payload.creditsError ? String(payload.creditsError) : 'empty payload')
        : ''
      return { accounts, error, raw: payload }
    }

    /**
     * CodeArts, with one escape hatch the plain read cannot offer.
     *
     * "Just signed in, still shows nothing" is the reported symptom, and it has
     * a mechanical cause: CodeArts keeps its own 60-second status cache, so the
     * first read after signing in can still answer with the pre-login state.
     * When the answer is `signed-out` or `expired` and this was not already a
     * forced read, read once more with `?force=1`. One extra request, only in
     * those two states, buys the whole "signed in but blank" case.
     */
    async function readCodearts(platform, force) {
      const first = await readCodeartsOnce(force === true)
      if (force === true) return first
      const status = first && first.raw ? first.raw.status : undefined
      if (status !== 'signed-out' && status !== 'expired') return first
      return readCodeartsOnce(true)
    }

    /**
     * WPS 灵犀: the Host half reads the desktop app's cookie jar and calls
     * lingxi.wps.cn (interface ported from dsh-checkin-all). The page only sees
     * the derived numbers, never the `wps_sid`.
     */
    async function readLingxi(platform) {
      const response = await fetchWithDeadline('/plugins/dsh-cyberegg/lingxi?action=status', {
        headers: { Accept: 'application/json' },
      })
      let payload = null
      try { payload = await response.json() } catch { /* non-JSON body */ }
      if (!response.ok) return { accounts: [], error: 'HTTP ' + response.status, raw: payload }
      if (payload && payload.needSid) {
        // Not an error state: the platform is installed but nothing is logged
        // in yet, so show the row with an honest "needs login" badge.
        return {
          accounts: [{
            accountId: 'lingxi',
            nickname: 'WPS 灵犀',
            credit: undefined,
            packages: [],
            expiry: '',
            checkedIn: undefined,
            needLogin: true,
            actionRequired: false,
            active: true,
            statusKnown: false,
            error: payload.message || '缺少 wps_sid',
          }],
          error: '',
          raw: payload,
        }
      }
      if (payload && payload.error) {
        return {
          accounts: [],
          error: String(payload.error) + (payload.message ? ' ' + payload.message : ''),
          raw: payload,
        }
      }
      return {
        accounts: [{
          accountId: 'lingxi',
          nickname: 'WPS 灵犀',
          credit: typeof payload.credits === 'number' ? payload.credits : undefined,
          packages: [],
          expiry: '',
          checkedIn: payload.claimed === true,
          streakDays: typeof payload.consecutiveDays === 'number' ? payload.consecutiveDays : undefined,
          actionRequired: false,
          active: true,
          statusKnown: payload.claimed === true || payload.claimable === true,
          error: '',
        }],
        error: '',
        raw: payload,
      }
    }

    /**
     * MobileClaw: its tokens are AES-sealed with a key derived from a
     * `master.key` the app fetches lazily, so no outside script can call its
     * API. What IS readable is the app's own log: every welfare claim and the
     * remaining balance. The Host half parses that log.
     */
    async function readMobileclaw(platform) {
      const response = await fetchWithDeadline('/plugins/dsh-cyberegg/mobileclaw', {
        headers: { Accept: 'application/json' },
      })
      let payload = null
      try { payload = await response.json() } catch { /* non-JSON body */ }
      if (!response.ok) return { accounts: [], error: 'HTTP ' + response.status, raw: payload }
      if (payload && payload.error) {
        return {
          accounts: [],
          error: String(payload.error) + (payload.message ? ' ' + payload.message : ''),
          raw: payload,
        }
      }
      const balance = payload && payload.balance ? payload.balance : null
      const claimed = payload && payload.dailyClaimedToday === true
      // Does this log actually cover today? `logDate` is the log *file*'s date;
      // `today` is the day the read happened. When they differ the app has not
      // run since, so the log holds no line for today — and a missing line is
      // not the same thing as a missing claim. Claiming `statusKnown: true` on
      // such a log made this row report 「未到账」 every day the app was closed,
      // which is the same false negative the Raccoon row had.
      const logDate = typeof payload.logDate === 'string' ? payload.logDate : ''
      const readDay = typeof payload.today === 'string' ? payload.today : ''
      const coversToday = logDate.length > 0 && logDate === readDay
      const expireTime = balance && typeof balance.expireTime === 'string' ? balance.expireTime : ''
      return {
        accounts: [{
          accountId: 'mobileclaw',
          nickname: 'MobileClaw',
          credit: balance && typeof balance.remain === 'number' ? balance.remain : undefined,
          packages: [],
          expiry: /^\d{4}-\d{2}-\d{2}/.test(expireTime) ? expireTime.slice(0, 10) : '',
          // 0 used to be published here whenever the day was not claimed, which the
          // row's `statusKnown` inference then read as a real observation.
          dailyRemaining: claimed && typeof payload.dailyAmount === 'number' ? payload.dailyAmount : undefined,
          checkedIn: claimed,
          actionRequired: false,
          active: true,
          statusKnown: coversToday,
          error: '',
        }],
        error: '',
        raw: payload,
      }
    }

    /**
     * Trae: read the Trae connector's own usage document instead of the
     * channel-pack balance.
     *
     * `/plugins/dsh-connect-trae/usage` is strictly better here: it carries the
     * vendor's display names (新用户福利 / 签到奖励 / 每月登录赠送), a per-pack
     * `expiresAtMs`, AND the account-level check-in state — the channel-pack
     * balance has none of the last two. It also lives under `/plugins/`, so it
     * needs no launch token to read.
     */
    async function readTrae(platform) {
      // Three editions behind one route: `cn` / `enterprise` / `ai`. The route
      // defaults to the domestic edition when no region is given, which is why
      // an international login was invisible here until now.
      const region = platform.region === 'ai' ? 'ai' : 'cn'
      const response = await fetchWithDeadline('/plugins/dsh-connect-trae/usage?region=' + region, {
        headers: { Accept: 'application/json' },
      })
      let payload = null
      try { payload = await response.json() } catch { /* non-JSON body */ }
      if (!response.ok) {
        if (response.status === 404) {
          return { accounts: [], error: '', missingDependency: 'dsh-connect-trae', raw: payload }
        }
        return { accounts: [], error: 'HTTP ' + response.status, raw: payload }
      }
      if (payload && payload.status && payload.status !== 'signed-in') {
        return {
          accounts: [{
            accountId: 'trae',
            nickname: 'Trae (CN)',
            credit: undefined,
            packages: [],
            expiry: '',
            checkedIn: undefined,
            needLogin: true,
            actionRequired: false,
            active: true,
            statusKnown: false,
            error: 'Trae 未登录：在 Trae 客户端登录一次',
          }],
          error: '',
          raw: payload,
        }
      }
      const credits = payload && payload.credits ? payload.credits : null
      const packList = credits && Array.isArray(credits.accounts) ? credits.accounts : []
      const packages = packList
        .map((entry) => ({
          name: typeof entry.displayDesc === 'string' ? entry.displayDesc : '',
          remaining: firstNum(entry.remain),
          expireMs: firstNum(entry.expiresAtMs),
        }))
        .filter((entry) => entry.remaining !== undefined)
      const checkin = payload && payload.checkin ? payload.checkin : null
      const accounts = Array.isArray(payload && payload.accounts) ? payload.accounts : []
      return {
        accounts: [{
          accountId: 'trae',
          nickname: accounts.length > 0 && accounts[0].accountName
            ? String(accounts[0].accountName)
            : (region === 'ai' ? 'Trae (Global)' : 'Trae (CN)'),
          credit: credits ? firstNum(credits.generalAvailable, credits.available) : undefined,
          packages,
          expiry: '',
          checkedIn: checkin ? checkin.checkedIn === true : undefined,
          streakDays: undefined,
          actionRequired: false,
          active: true,
          statusKnown: Boolean(checkin),
          current: true,
          error: '',
        }],
        error: '',
        raw: payload,
      }
    }

    /**
     * 豆包：读 dsh-connect-doubao 的额度视图。
     *
     * 它给的**不是积分**，而是窗口百分比：`windows.fiveHour` / `windows.weekly` /
     * `windows.package` 各带一个 `remainingPercent`，`windows.incentive` 是活动赠送
     * 的数组（可能有多条，每条有自己的 label / usedAmount / totalAmount）。
     *
     * 所以这一行的 `credit` 留空——百分比加进顶部的「剩余合计」就是个假数字。
     * 额度只以一句摘要放在 pill 位置（`quotaText`），由渲染层直接摆出来。
     *
     * 没有每日签到：seed 里 `claim: 'none'`，徽章固定「不支持」，也不进分母。
     */
    async function readDoubao(platform) {
      // 这个插件的额度视图有 5 分钟缓存（QUOTA_TTL_MS = 3e5），而 GET 不穿透它。
      // 面板的「刷新」是用户想立刻看到刚签到/刚做完任务的结果，所以优先用 POST：
      // 它会 invalidateQuotaCache() 再读一次上游。POST 的门槛是一个写标记头
      // （guard 里 `options.write === true` 要求 `x-dsh-doubao-write` 存在），
      // 同源请求满足它的 loopback Origin 检查。
      // 若碰到 403/405（老版本或更严的策略），退回 GET，宁可拿缓存也不要报错。
      const call = (force) => fetchWithDeadline('/plugins/dsh-connect-doubao/quota', force
        ? {
            method: 'POST',
            headers: {
              Accept: 'application/json',
              'content-type': 'application/json',
              'x-dsh-doubao-write': '1',
            },
            body: '{}',
          }
        : { headers: { Accept: 'application/json' } })
      let response = await call(true)
      if (response.status === 403 || response.status === 405) response = await call(false)
      let payload = null
      try { payload = await response.json() } catch { /* non-JSON body */ }
      if (!response.ok) {
        if (response.status === 404) {
          return { accounts: [], error: '', missingDependency: 'dsh-connect-doubao', raw: payload }
        }
        return { accounts: [], error: 'HTTP ' + response.status, raw: payload }
      }
      const windows = payload && payload.windows ? payload.windows : null
      if (!windows) {
        // 登录态没了或上游读失败时，路由回的是 { error } —— 那不等于「额度为 0」，
        // 所以这里报 error 而不是造一行 0%。
        return {
          accounts: [],
          error: payload && payload.error ? String(payload.error) : 'quota unavailable',
          raw: payload,
        }
      }
      // 绝对值优先。上游给的是 `used_amount` / `total_amount`（卡片上写成
      // 「已用 0/2,142」），而百分比在“一点没用”时永远是 100%，看不出还剩多少。
      // 5 小时窗与周窗自 2026-11 起上游已不再下发（见插件源码注释），现在只有
      // 两项：套餐额度（window_type 4）与活动赠送（window_type 3）。
      const amountOf = (win) => {
        if (!win) return undefined
        const total = typeof win.totalAmount === 'number' ? win.totalAmount : undefined
        if (total === undefined || total <= 0) return undefined
        const used = typeof win.usedAmount === 'number' ? win.usedAmount : 0
        return { total, remain: Math.max(0, total - used) }
      }
      const pkg = amountOf(windows.package)
      // 「天天领额度」每天发一笔、每笔自发放起 30 天有效，上游会同时挂着好几条
      // （今天 200、昨天 200、没花完的……）。只取第一条会把额度读小，这里求和。
      const bonusList = (Array.isArray(windows.incentive) ? windows.incentive : [])
        .map(amountOf)
        .filter((entry) => entry !== undefined)
      const bonus = bonusList.length > 0
        ? {
            total: bonusList.reduce((sum, entry) => sum + entry.total, 0),
            remain: bonusList.reduce((sum, entry) => sum + entry.remain, 0),
          }
        : undefined
      const parts = []
      const thousands = (n) => n.toLocaleString('en-US')
      if (pkg) parts.push(thousands(pkg.remain))
      if (bonus) parts.push('+' + thousands(bonus.remain))
      const planName = payload && typeof payload.plan === 'string' ? payload.plan : ''
      // 免费档（`plan: "免费体验"`）三项窗口全空时，不能显示「—」——那读起来像
      // 读取失败。有套餐名就把套餐名摆出来，让「没有额度」与「没读到」分得开。
      const quotaText = parts.length > 0
        ? parts.join(' · ')
        : (planName.length > 0 ? planName : undefined)
      // 套餐剩余 + 活动剩余 = 这一行的余额，让它进顶部的「剩余合计」。
      // 两项都没有绝对值时留 undefined，不会被当成 0 混进统计。
      const credit = pkg === undefined && bonus === undefined
        ? undefined
        : (pkg ? pkg.remain : 0) + (bonus ? bonus.remain : 0)
      return {
        accounts: [{
          accountId: 'doubao',
          // 套餐名常常本身就带「豆包」二字（例如「豆包工作体验套餐」），
      // 再加前缀会变成「豆包 · 豆包工作体验套餐」。
          nickname: planName
            ? (planName.indexOf('豆包') === 0 ? planName : '豆包 · ' + planName)
            : '豆包',
          credit,
          packages: [],
          expiry: '',
          quotaText: quotaText,
          checkedIn: undefined,
          actionRequired: false,
          active: true,
          statusKnown: false,
          error: payload && payload.exhausted === true ? 'quota exhausted' : '',
        }],
        error: '',
        raw: payload,
      }
    }

    async function readPlatform(platform, force) {
      if (platform.kind === 'pack') return readPackPlatform(platform)
      if (platform.id === 'workbuddy' || platform.id === 'workbuddyglobal') return readWorkbuddy(platform)
      if (platform.id === 'codearts') return readCodearts(platform, force)
      if (platform.id === 'lingxi') return readLingxi(platform)
      if (platform.id === 'mobileclaw') return readMobileclaw(platform)
      if (platform.id === 'trae') return readTrae(platform)
      if (platform.id === 'teleagent') return readTeleagent(platform)
      if (platform.id === 'doubao') return readDoubao(platform)
      return { accounts: [], error: 'unsupported' }
    }

    /** Sum every account's remaining credit in one read (undefined when none read). */
    function totalCreditOf(accounts) {
      const values = (accounts || [])
        .map((row) => row.credit)
        .filter((value) => typeof value === 'number' && isFinite(value))
      if (values.length === 0) return undefined
      return values.reduce((sum, value) => sum + value, 0)
    }

    /** Sum the remaining credit of one account (or the whole platform) from a read. */
    function creditOf(readResult, account) {
      if (!readResult || !Array.isArray(readResult.accounts)) return undefined
      const rows = account
        ? readResult.accounts.filter((row) => row.accountId === account.accountId)
        : readResult.accounts
      const values = rows
        .map((row) => row.credit)
        .filter((value) => typeof value === 'number' && isFinite(value))
      if (values.length === 0) return undefined
      return values.reduce((sum, value) => sum + value, 0)
    }

    async function claimPlatform(platform, account) {
      if (platform.kind === 'pack') {
        const value = await packRpc('credits.claimAll', { provider: platform.provider }, 120000)
        const results = (value && value.results) || []
        // Carry the raw reply out for the store: when a provider answers "no
        // activity to claim", the campaign list in here is the only evidence of
        // *why*, and it never reached any log before.
        const raw = value && typeof value === 'object' ? value : value
        if (account) {
          const hit = results.find((row) => row.accountId === account.accountId)
          const outcome = hit && hit.outcome ? hit.outcome : null
          if (!outcome) return { message: 'claimed', rows: [{ accountId: account.accountId, kind: 'claimed' }], raw }
          return { message: outcome.message || outcome.kind, rows: [{ accountId: hit.accountId, kind: outcome.kind }], raw }
        }
        return {
          message: results.length === 0
            ? 'claimed'
            : results.map((row) => (row.outcome && (row.outcome.message || row.outcome.kind)) || 'done').join(' · '),
          rows: results.map((row) => ({
            accountId: row.accountId,
            kind: (row.outcome && row.outcome.kind) || 'claimed',
          })),
          raw,
        }
      }
      if (platform.id === 'workbuddy' || platform.id === 'workbuddyglobal') {
        // This route checks in the region's CURRENT account: it takes no
        // accountId, so only the row the plugin marks `current` may fire it.
        const region = platform.region === 'global' ? 'global' : 'cn'
        const payload = await httpPost('/plugins/dsh-connect-workbuddy/checkin?region=' + region, {})
        const kind = payload && payload.alreadyCheckedIn === true ? 'already-claimed' : 'claimed'
        return {
          message: describeClaim(payload),
          rows: account ? [{ accountId: account.accountId, kind }] : [],
        }
      }
      if (platform.id === 'codearts') {
        const payload = await httpPost('/api/codearts/claim', { accountId: account ? account.accountId : undefined })
        return {
          message: describeClaim(payload),
          rows: account ? [{ accountId: account.accountId, kind: 'claimed' }] : [],
        }
      }
      if (platform.id === 'lingxi') {
        const payload = await httpPost('/plugins/dsh-cyberegg/lingxi?action=claim', {})
        const kind = payload && payload.alreadyClaimed === true ? 'already-claimed' : 'claimed'
        return {
          message: (payload && (payload.message || payload.error)) || 'claimed',
          rows: account ? [{ accountId: account.accountId, kind }] : [],
        }
      }
      if (platform.id === 'teleagent') {
        // `credits.claim` re-queries the panel internally, so its `claimed`
        // cannot tell "just claimed" from "claimed earlier". Ask first: a day
        // already claimed is answered without touching the upstream.
        const before = await teleagentRpc('credits.status').catch(() => null)
        if (before && before.claimed === true) {
          return {
            message: '今日已领',
            rows: account ? [{ accountId: account.accountId, kind: 'already-claimed' }] : [],
          }
        }
        await teleagentRpc('credits.claim')
        return {
          message: '已领取',
          rows: account ? [{ accountId: account.accountId, kind: 'claimed' }] : [],
        }
      }
      if (platform.id === 'trae') {
        // The Trae connector claims one account per call and answers
        // `{ claimed, alreadyCheckedIn }`; no batch form exists.
        const region = platform.region === 'ai' ? 'ai' : 'cn'
        const payload = await httpPost(
          '/plugins/dsh-connect-trae/checkin?region=' + region + '&accountId=' + encodeURIComponent(account ? account.accountId : ''),
          {},
        )
        const already = payload && (payload.alreadyCheckedIn === true || payload.claimed === false)
        return {
          message: (payload && (payload.message || payload.error)) || (already ? 'already-claimed' : 'claimed'),
          rows: account ? [{ accountId: account.accountId, kind: already ? 'already-claimed' : 'claimed' }] : [],
        }
      }
      throw new Error('no claim route')
    }

    // ── view helpers ──────────────────────────────────────────────────────
    const S = {
      page: {
        padding: '24px 28px 40px',
        maxWidth: 980,
        margin: '0 auto',
        height: '100%',
        minHeight: 0,
        overflowY: 'auto',
        overscrollBehavior: 'contain',
        boxSizing: 'border-box',
        position: 'relative',
        color: 'var(--dsw-alias-label-primary)',
        fontSize: 13,
        lineHeight: 1.5,
      },
      /** Decorative mascot: never intercepts a click, never covers the text.
       *
       * Its width is capped by the empty gutter to the right of the 980px content
       * column, so it can only ever occupy space the rows do not use. On a narrow
       * panel that gutter collapses and the image simply shrinks out of sight
       * instead of being drawn under the table. */
      mascotLayer: {
        position: 'fixed',
        right: 0,
        bottom: 0,
        height: '68vh',
        maxHeight: 780,
        width: 'auto',
        maxWidth: 'calc((100vw - 1000px) / 2)',
        objectFit: 'contain',
        objectPosition: 'right bottom',
        pointerEvents: 'none',
        userSelect: 'none',
        zIndex: 0,
        opacity: 0.5,
      },
      /** Everything interactive rides above the mascot layer. */
      contentLayer: { position: 'relative', zIndex: 1 },
      headRow: { display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 },
      title: { fontSize: 20, fontWeight: 600, margin: 0, letterSpacing: '-0.01em' },
      subtitle: { margin: '4px 0 0', color: 'var(--dsw-alias-label-secondary)', fontSize: 12.5 },
      summary: {
        display: 'flex', flexWrap: 'wrap', gap: 10, margin: '18px 0 22px',
      },
      statCard: {
        flex: '1 1 180px', minWidth: 168, background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 10, padding: '12px 14px',
      },
      statLabel: { fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)', letterSpacing: '0.02em' },
      statValue: { fontSize: 22, fontWeight: 600, marginTop: 4, fontVariantNumeric: 'tabular-nums' },
      statNote: { fontSize: 10.5, color: 'var(--dsw-alias-label-secondary)', marginTop: 4, lineHeight: 1.35 },
      baselineNote: {
        margin: '8px 0 0', padding: '6px 10px', borderRadius: 7, fontSize: 11.5,
        color: 'var(--dsw-alias-label-secondary)', background: 'var(--dsw-alias-bg-layer-2)',
        lineHeight: 1.45,
      },
      group: {
        border: '1px solid var(--dsw-alias-border-l1)', borderRadius: 12, marginBottom: 10,
        background: 'var(--dsw-alias-bg-layer-1)', overflow: 'hidden',
      },
      groupHead: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px',
        cursor: 'grab', userSelect: 'none',
        // The row carries caret, dot, name, credit pill, check-in count, time,
        // hide button, interval select and refresh. On a narrow panel they used
        // to overflow and the right-hand controls (including ×) were clipped by
        // the group's `overflow: hidden`; wrapping keeps every control visible.
        flexWrap: 'wrap', rowGap: 6,
      },
      groupName: { fontWeight: 600, fontSize: 13.5, minWidth: 120 },
      spacer: { flex: 1 },
      pill: {
        fontSize: 11.5, padding: '1px 7px', borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l1)', color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums',
      },
      iconBtn: {
        border: '1px solid var(--dsw-alias-border-l1)', background: 'transparent',
        color: 'var(--dsw-alias-label-primary)', borderRadius: 7, padding: '3px 9px',
        fontSize: 12, cursor: 'pointer',
      },
      select: {
        border: '1px solid var(--dsw-alias-border-l1)', background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)', borderRadius: 7, padding: '3px 4px', fontSize: 11.5,
      },
      rows: { borderTop: '1px solid var(--dsw-alias-border-l1)' },
      row: {
        display: 'flex', alignItems: 'center', gap: 10, padding: '9px 12px 9px 34px',
        borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      rowFirst: { borderTop: 'none' },
      acct: { minWidth: 150, fontWeight: 500 },
      acctSub: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      credit: { fontVariantNumeric: 'tabular-nums', fontWeight: 600, fontSize: 14 },
      muted: { color: 'var(--dsw-alias-label-secondary)', fontSize: 12 },
      err: { color: 'var(--dsw-alias-state-error-primary)', fontSize: 11.5 },
      ok: { color: 'var(--dsw-alias-state-success-primary)', fontSize: 11.5 },
      warn: { color: 'var(--dsw-alias-state-warn-primary)', fontSize: 11.5 },
      idle: { color: 'var(--dsw-alias-state-idle-primary)', fontSize: 11.5 },
      caret: { width: 14, display: 'inline-block', textAlign: 'center', color: 'var(--dsw-alias-label-secondary)' },
      diag: {
        margin: '0 12px 10px 34px', padding: 8, borderRadius: 8, fontSize: 11,
        background: 'var(--dsw-alias-bg-layer-2)', color: 'var(--dsw-alias-label-secondary)',
        whiteSpace: 'pre-wrap', wordBreak: 'break-all', maxHeight: 180, overflow: 'auto',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      },
      historyRow: {
        display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px 9px 34px',
        borderTop: '1px solid var(--dsw-alias-border-l1)', flexWrap: 'wrap',
      },
      historyLabel: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)' },
      historyChip: {
        fontSize: 11.5, padding: '1px 8px', borderRadius: 999,
        border: '1px solid var(--dsw-alias-border-l1)', color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums',
      },
      hiddenRow: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6,
        marginTop: 16, paddingTop: 12, borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      newsBar: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8,
        margin: '14px 0 0', padding: '8px 12px', borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      newsLabel: { fontSize: 11.5, fontWeight: 600, color: 'var(--dsw-alias-label-secondary)' },
      newsNote: { fontSize: 11, color: 'var(--dsw-alias-label-secondary)', opacity: 0.75 },
      newsLink: {
        fontSize: 11.5, padding: '1px 8px', borderRadius: 999, textDecoration: 'none',
        border: '1px solid var(--dsw-alias-border-l2)',
        color: 'var(--dsw-alias-brand-primary)', display: 'inline-block',
      },
      expiryBar: {
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8,
        margin: '0 0 18px', padding: '8px 12px', borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l1)',
      },
      expiryCounts: {
        fontSize: 11.5, color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums',
      },
      expiryList: {
        flexBasis: '100%', marginTop: 6, paddingTop: 6,
        borderTop: '1px solid var(--dsw-alias-border-l1)',
      },
      expiryRow: { display: 'flex', alignItems: 'center', gap: 10, padding: '4px 2px', fontSize: 12 },
      expiryDate: {
        minWidth: 84, color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums',
      },
      expiryWho: { minWidth: 140 },
      platformNote: {
        padding: '0 12px 8px 34px', fontSize: 11,
        color: 'var(--dsw-alias-label-secondary)', opacity: 0.8,
      },
      missingCard: {
        margin: '0 0 12px', padding: '10px 12px', borderRadius: 10,
        background: 'var(--dsw-alias-bg-layer-2)',
        border: '1px solid var(--dsw-alias-state-warn-primary)',
      },
      missingHead: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 },
      missingTitle: {
        fontSize: 12.5, fontWeight: 600,
        color: 'var(--dsw-alias-state-warn-primary)',
      },
      missingBody: { fontSize: 12, marginBottom: 6, lineHeight: 1.6 },
      missingCmd: { marginBottom: 6 },
      missingCode: {
        display: 'inline-block', padding: '3px 8px', borderRadius: 6, fontSize: 11.5,
        background: 'var(--dsw-alias-bg-layer-1)',
        border: '1px solid var(--dsw-alias-border-l1)',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
        wordBreak: 'break-all',
      },
      missingFoot: { display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
      expiryNearestLabel: {
        marginTop: 6, paddingTop: 6, fontSize: 11,
        color: 'var(--dsw-alias-label-secondary)',
        borderTop: '1px dashed var(--dsw-alias-border-l1)',
      },
    }

    function formatCredit(value) {
      if (value === undefined || value === null) return '—'
      if (Math.abs(value) >= 1000000) return (value / 1000000).toFixed(2) + 'M'
      if (Math.abs(value) >= 10000) return (value / 1000).toFixed(1) + 'k'
      return String(Math.round(value * 100) / 100)
    }
    /**
     * Exact cents, no compact suffix — used for the bucket breakdown, where
     * `10.1k` would hide which half of the balance is about to expire. The
     * main number keeps `formatCredit` so the panel stays one visual system.
     */
    function formatExact(value) {
      if (value === undefined || value === null) return '—'
      return String(Math.round(value * 100) / 100)
    }
    /** Epoch ms → local (UTC+8) calendar day, the clock these quotas expire on. */
    function formatDate(ms) {
      if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) return ''
      const shifted = new Date(ms + 8 * HOUR)
      if (Number.isNaN(shifted.getTime())) return ''
      return shifted.toISOString().slice(0, 10)
    }
    function formatAgo(ts) {
      if (!ts) return ''
      const diff = Date.now() - ts
      if (diff < 60000) return 'now'
      if (diff < HOUR) return Math.floor(diff / 60000) + 'm'
      if (diff < 24 * HOUR) return Math.floor(diff / HOUR) + 'h'
      return Math.floor(diff / (24 * HOUR)) + 'd'
    }

    // ── state hook ────────────────────────────────────────────────────────
    function useDashboard() {
      const [prefs, setPrefs] = useState(loadPrefs)
      const [platforms, setPlatforms] = useState(() => {
        const map = {}
        for (const seed of PLATFORM_SEED) {
          map[seed.id] = { status: 'idle', accounts: [], error: '', missingDependency: '', at: 0, claiming: false, notice: '', diag: null }
        }
        return map
      })
      const inflight = useRef(new Set())
      // Every read hits an upstream once per account, so they run one at a time:
      // a burst of nine platforms is exactly how these accounts get rate-limited.
      const queueRef = useRef(Promise.resolve())
      const enqueue = useCallback((task) => {
        const run = queueRef.current.then(task, task)
        queueRef.current = run.then(() => undefined, () => undefined)
        return run
      }, [])
      // `auto-checkin.json` today: the provider-level fallback for channels
      // whose own status RPC is not implemented (everything except MiniMax).
      const [auto, setAuto] = useState(null)
      // Today's locally recorded claim successes (see LEDGER_KEY notes).
      const [ledger, setLedger] = useState(loadLedger)
      // Per-platform daily credit totals, kept for the last few days.
      const [history, setHistory] = useState(loadHistory)

      /**
       * Pull the durable copy from the Host once on mount.
       *
       * `localStorage` was the only store and it is keyed by origin, so each DSH
       * restart on a new loopback port looked like a fresh install: the baseline
       * behind "did today's grant land" simply disappeared. The Host file does
       * not care about ports, restarts or browser-profile resets, and wins when
       * both copies exist.
       */
      useEffect(() => {
        let alive = true
        httpGet(STORE_ROUTE).then((doc) => {
          if (!alive || !doc || typeof doc !== 'object') return
          if (doc.history && typeof doc.history === 'object' && Object.keys(doc.history).length > 0) {
            try { window.localStorage.setItem(HISTORY_KEY, JSON.stringify(doc.history)) } catch { /* optional */ }
            setHistory(doc.history)
          }
          if (doc.ledger && doc.ledger.date === todayKey()) {
            try { window.localStorage.setItem(LEDGER_KEY, JSON.stringify(doc.ledger)) } catch { /* optional */ }
            setLedger(doc.ledger)
          }
          if (doc.prefs && typeof doc.prefs === 'object') {
            const next = normalizePrefs(doc.prefs)
            try { window.localStorage.setItem(STORE_KEY, JSON.stringify(next)) } catch { /* optional */ }
            setPrefs(next)
          }
        }).catch(() => {
          /* no store yet — the panel starts from localStorage */
        })
        return () => { alive = false }
      }, [])

      const patchPrefs = useCallback((next) => {
        setPrefs((current) => {
          const merged = typeof next === 'function' ? next(current) : { ...current, ...next }
          savePrefs(merged)
          return merged
        })
      }, [])

      const intervalOf = useCallback(
        (id) => {
          const stored = prefs.intervals[id]
          return typeof stored === 'number' ? stored : DEFAULT_INTERVAL
        },
        [prefs.intervals],
      )

      const refresh = useCallback(async (id, showRaw, force) => {
        if (inflight.current.has(id)) return null
        const seed = PLATFORM_SEED.find((entry) => entry.id === id)
        if (!seed) return
        inflight.current.add(id)
        setPlatforms((current) => ({ ...current, [id]: { ...current[id], status: 'loading', error: '' } }))
        try {
          const result = await enqueue(() => readPlatform(seed, force === true))
          setPlatforms((current) => ({
            ...current,
            [id]: {
              ...current[id],
              status: 'ok',
              accounts: result.accounts || [],
              error: result.error || '',
              missingDependency: result.missingDependency || '',
              at: Date.now(),
              diag: showRaw === true ? result.raw || null : current[id].diag,
            },
          }))
          // Keep the last upstream answer per platform on the Host, trimmed.
          // Diagnosing a wrong verdict ("why does this row think it did not
          // arrive") needs the real payload, and asking the user to Alt+click and
          // paste JSON every round is a bad trade.
          if (result.raw !== undefined && result.raw !== null) {
            try {
              persistToHost({ raw: { [id]: JSON.stringify(result.raw).slice(0, 4000) } })
            } catch { /* diagnosis only */ }
          }
          const total = totalCreditOf(result.accounts)
          if (total !== undefined) {
            setHistory((current) => {
              const today = todayKey()
              const list = current[id] || []
              const previousToday = list.find((entry) => entry.date === today)
              const kept = list.filter((entry) => entry.date !== today)
              // `first` keeps today's very first reading instead of overwriting it
              // on every refresh. Without it a single stored point can only answer
              // "same as today", never "it moved since I looked".
              const first = previousToday
                ? (typeof previousToday.first === 'number' ? previousToday.first : previousToday.total)
                : total
              // `max` keeps today's highest reading: with only the latest value, a
              // grant that was spent again later in the day looks like nothing
              // happened.
              const peak = Math.max(
                typeof previousToday === 'object' && previousToday !== null && typeof previousToday.max === 'number'
                  ? previousToday.max
                  : total,
                total,
              )
              kept.push({ date: today, total, first, max: peak })
              kept.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
              const next = { ...current, [id]: kept.slice(-3) }
              saveHistory(next)
              return next
            })
          }
          return result
        } catch (error) {
          setPlatforms((current) => ({
            ...current,
            [id]: { ...current[id], status: 'error', error: String((error && error.message) || error), at: Date.now() },
          }))
          return null
        } finally {
          inflight.current.delete(id)
        }
      }, [])

      const claim = useCallback(async (id, account) => {
        const seed = PLATFORM_SEED.find((entry) => entry.id === id)
        if (!seed) return
        setPlatforms((current) => ({ ...current, [id]: { ...current[id], claiming: true, notice: '' } }))
        try {
          // Evidence, not trust: read the balance, claim, then keep re-reading
          // until the balance actually increases or the window closes. Only a
          // real increase proves the check-in — an "ok" reply from the claim
          // route alone does not, and a single guessed sleep either misses a
          // slow settlement or wastes the user's time waiting for a fast one.
          const beforeRead = await refresh(id, false, true)
          const before = creditOf(beforeRead, account)
          const result = await claimPlatform(seed, account)
          if (result && result.raw !== undefined && result.raw !== null) {
            try {
              persistToHost({ raw: { [id + ':claim']: JSON.stringify(result.raw).slice(0, 4000) } })
            } catch { /* diagnosis only */ }
          }
          // An upstream can answer with a verdict that has nothing left to settle:
          // "no activity to claim" (Qoder), "already claimed today", or a hard
          // failure. Only an accepted claim can still turn into a balance change,
          // so only then is the 6-second polling window worth spending — otherwise
          // the user watches a spinner for a conclusion already given.
          const immediateOutcome = (result.rows && result.rows[0] && result.rows[0].kind) || 'unknown'
          const worthWaiting = immediateOutcome === 'claimed' || immediateOutcome === 'unknown'
          let after
          let delta
          if (worthWaiting) {
            const settleBy = Date.now() + CLAIM_SETTLE_TOTAL_MS
            while (Date.now() < settleBy) {
              await new Promise((resolve) => setTimeout(resolve, CLAIM_SETTLE_STEP_MS))
              const read = await refresh(id, false, true)
              after = creditOf(read, account)
              if (before === undefined || after === undefined) { delta = undefined; continue }
              delta = after - before
              if (delta > 0) break
            }
          }
          const fallbackOutcome = (result.rows && result.rows[0] && result.rows[0].kind) || 'unknown'
          const rows = (result.rows && result.rows.length > 0)
            ? result.rows
            : (account ? [{ accountId: account.accountId, kind: fallbackOutcome }] : [])
          if (rows.length > 0) {
            setLedger((current) => {
              const base = current.date === todayKey()
                ? { date: current.date, rows: { ...current.rows } }
                : { date: todayKey(), rows: {} }
              for (const row of rows) {
                base.rows[id + '|' + row.accountId] = {
                  at: Date.now(),
                  before,
                  // When the upstream gave a verdict that needed no settlement, the
                  // balance was not re-read: record it as unchanged rather than
                  // leaving `after`/`delta` undefined, which reads like "never
                  // measured" and forces every later check back onto weaker
                  // evidence.
                  after: after === undefined ? before : after,
                  delta: delta === undefined ? 0 : delta,
                  outcome: row.kind || fallbackOutcome,
                }
              }
              saveLedger(base)
              return base
            })
          }
          const verified = typeof delta === 'number' && delta > 0
          // Four endings, not two. Only an accepted-but-unsettled claim is a delay.
          // "inactive" and "failed" are conclusions the upstream already reached,
          // and reporting them as 延迟超时 claimed a slow settlement that was never
          // pending — Qoder's "当前没有可领取的活动" has been shown as "延迟超时",
          // which reads as an outage rather than "nothing to claim today".
          // Qoder 国际服的结局要单独说：官方已经把每日登录奖励下线了（2026-11-19
          // 实测、2026-11-20 用户确认），而上游对点击的回应仍是「当前没有可领取的
          // 活动」——那句话读起来像插件漏签。只改写文案，不拦截调用：官方若恢复
          // 活动，会走回上面的 claimed 分支，这段自然失效。
          const vendorCanceled = (seed.id === 'qoder' || seed.id === 'qodercn') && fallbackOutcome === 'inactive'
          const notice = verified
            ? '+' + delta
            : vendorCanceled
              ? VENDOR_CANCELED
              : (fallbackOutcome === 'already-claimed'
                ? 'already-claimed'
                : (fallbackOutcome === 'inactive' || fallbackOutcome === 'failed')
                  ? (result.message || fallbackOutcome)
                  : 'delayed:' + (result.message || fallbackOutcome))
          setPlatforms((current) => ({ ...current, [id]: { ...current[id], claiming: false, notice } }))
        } catch (error) {
          const message = String((error && error.message) || error)
          setPlatforms((current) => ({ ...current, [id]: { ...current[id], claiming: false, notice: message } }))
        }
      }, [refresh])

      const refreshAuto = useCallback(async () => {
        try {
          const value = await packRpc('usage.autoCheckin', {})
          setAuto(value && value.autoCheckin ? value.autoCheckin : null)
        } catch {
          /* the auto check-in state is optional; the panel still works without it */
        }
      }, [])

      const order = useMemo(() => {
        const known = new Set(PLATFORM_SEED.map((entry) => entry.id))
        const kept = prefs.order.filter((id) => known.has(id))
        for (const entry of PLATFORM_SEED) if (!kept.includes(entry.id)) kept.push(entry.id)
        return kept
      }, [prefs.order])

      const move = useCallback((fromId, toId) => {
        if (fromId === toId) return
        patchPrefs((current) => {
          const list = current.order.slice()
          const from = list.indexOf(fromId)
          const to = list.indexOf(toId)
          if (from < 0 || to < 0) return current
          list.splice(from, 1)
          list.splice(to, 0, fromId)
          return { ...current, order: list }
        })
      }, [patchPrefs])

      const toggleCollapsed = useCallback((id) => {
        patchPrefs((current) => ({
          ...current,
          collapsed: { ...current.collapsed, [id]: !current.collapsed[id] },
        }))
      }, [patchPrefs])

      const setIntervalFor = useCallback((id, ms) => {
        patchPrefs((current) => ({ ...current, intervals: { ...current.intervals, [id]: ms } }))
      }, [patchPrefs])

      /** Hide/show one platform: hidden platforms drop out of the list AND the totals. */
      const toggleHidden = useCallback((id) => {
        patchPrefs((current) => ({
          ...current,
          hidden: { ...current.hidden, [id]: current.hidden[id] !== true },
        }))
      }, [patchPrefs])

      /**
       * Pin today's baseline right before the browser leaves for the vendor page.
       *
       * A `link` claim happens on a site this panel cannot watch: the balance it
       * reads afterwards already contains the grant, so there is nothing left to
       * compare it against. Remembering what the balance was at the moment the
       * user clicked through is the only honest way to prove the claim landed —
       * and it rides on `history[platform].first`, which is exactly the value
       * `dailyMoveOf` already compares the next reading against.
       */
      const markLinkBaseline = useCallback((platformId, row) => {
        if (!row || typeof row.credit !== 'number') return
        setHistory((current) => {
          const today = todayKey()
          const previous = (current[platformId] || []).find((entry) => entry.date === today)
          const kept = (current[platformId] || []).filter((entry) => entry.date !== today)
          // Pinning must not move the baseline it exists to preserve. Today's
          // `first` reading is the lowest balance we saw today, and `max` is the
          // peak — together they are what proves "it went up and was spent again".
          // Overwriting both with the balance at click time (as this used to when
          // today already had a snapshot) erased exactly that: a day whose grant
          // arrived before an older pack expired came back as a flat 0.
          const first = previous && typeof previous.first === 'number' ? previous.first : row.credit
          const peak = Math.max(
            previous && typeof previous.max === 'number' ? previous.max : row.credit,
            row.credit,
            first,
          )
          kept.push({ date: today, total: row.credit, first, max: peak, pinnedAt: Date.now() })
          kept.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
          const next = { ...current, [platformId]: kept.slice(-3) }
          saveHistory(next)
          return next
        })
      }, [])

      return {
        prefs, platforms, order, intervalOf, refresh, claim, move, toggleCollapsed, setIntervalFor, toggleHidden, auto, refreshAuto, ledger, history, markLinkBaseline,
      }
    }

    // ── components ────────────────────────────────────────────────────────
    function PanelIcon({ size }) {
      const px = typeof size === 'number' && size > 0 ? size : 16
      return h('svg', {
        width: px, height: px, viewBox: '0 0 64 64', fill: 'none',
        stroke: 'currentColor', strokeWidth: 5, strokeLinecap: 'round',
        'aria-hidden': true, focusable: 'false',
      },
        h('circle', { cx: 32, cy: 32, r: 22, opacity: 0.5 }),
        h('path', { d: 'M22 43V32' }),
        h('path', { d: 'M32 43V25' }),
        h('path', { d: 'M42 43V36' }),
      )
    }

    function PlatformRow(props) {
      const { seed, state, auto, ledger, history, historyMap, t, interval, onRefresh, onClaim, onInterval, onCollapse, onHide, collapsed, onDragStart, onDrop, onLinkOpen } = props
      const accounts = state.accounts || []
      const known = accounts.filter((row) => row.credit !== undefined)
      const total = known.reduce((sum, row) => sum + row.credit, 0)
      // Provider-level fallback: the channel's own status RPC exists only for
      // MiniMax, so every other channel's "did I check in today" comes from
      // today's auto-check-in sentence.
      const channelState =
        auto && auto.lastDate === todayKey()
          ? ((auto.channels || []).find((entry) => entry.provider === seed.provider) || null)
          : null
      const check = channelState ? parseChannelText(channelState.text) : null
      // When the channel has a sentence, trust it. When the state exists but the
      // day is not today, today's run has not happened yet → not checked in.
      const providerChecked = check
        ? (check.applicable ? check.checked : null)
        : (auto ? false : null)
      const today = todayKey()
      const ledgerOf = (accountId) => ledgerEntryOf(ledger, seed.id, accountId)
      const isDone = (row) => isRowDone(row, seed, ledger, historyMap, auto)
      // The denominator is what can actually check in: a disabled or excluded
      // account never counts as a missed check-in.
      const activeAccounts = accounts.filter((row) => row.active !== false)
      // 有些来源只给「窗口剩余百分比」，没有积分绝对值（豆包）。那一行不显示积分，
      // 直接把摘要摆进 pill；百分比一旦参与顶部合计就是一个假数字。
      const quotaSummary = activeAccounts.length === 1 && typeof activeAccounts[0].quotaText === 'string'
        ? activeAccounts[0].quotaText
        : undefined
      const checked = activeAccounts.filter(isDone).length
      const statusKnown = activeAccounts.some((row) =>
        row.statusKnown
        || Boolean(ledgerOf(row.accountId))
        || ((seed.claim === 'auto' || seed.claim === 'link') && typeof row.dailyRemaining === 'number')
      ) || providerChecked !== null
      const pending = seed.refreshHourUtc8 ? qoderBeforeRefresh(seed) : false
      // 绿点 = 「今天确实进账了」，不再要求 `statusKnown`。
      //
      // 原来的条件是 `statusKnown && checked === 全部账号`：一个平台只要上游不给
      // 「今天签没签」的布尔值（豆包、Raccoon 的部分场景），statusKnown 就是 false，
      // 圆点永远是黄的——哪怕余额刚涨过。`checked` 本身走的是 `isRowDone`，它认的是
      // 「余额真的增加了」或「上游明确说已签」，而余额比较已经用
      // `min(昨天 total, 今天 first)` 做基线，跨日过期冲抵新到账那种情况不会再判成 0。
      // 所以这里只需要看有没有账号被判定为「今天已办」。
      const dotColor =
        state.status === 'error' ? 'var(--dsw-alias-state-error-primary)'
        : state.status === 'loading' ? 'var(--dsw-alias-state-idle-primary)'
        : checked > 0 ? 'var(--dsw-alias-state-success-primary)'
        : 'var(--dsw-alias-state-warn-primary)'

      return h('div', {
        style: S.group,
        draggable: true,
        onDragStart: (event) => { onDragStart(seed.id); try { event.dataTransfer.setData('text/plain', seed.id) } catch {} },
        onDragOver: (event) => event.preventDefault(),
        onDrop: (event) => { event.preventDefault(); onDrop(seed.id) },
      },
        h('div', { style: S.groupHead, onClick: () => onCollapse(seed.id) },
          h('span', { style: S.caret }, collapsed ? '▸' : '▾'),
          h('span', { style: { width: 8, height: 8, borderRadius: 999, background: dotColor } }),
          h('span', { style: S.groupName }, seed.label),
          h('button', {
            style: { ...S.iconBtn, padding: '1px 6px', fontSize: 11, lineHeight: '16px' },
            title: t('hide'),
            onClick: (event) => { event.stopPropagation(); onHide(seed.id) },
          }, t('hideShort')),
          seed.detailUrl
            ? h('a', {
                href: seed.detailUrl,
                target: '_blank',
                rel: 'noopener noreferrer',
                style: { ...S.iconBtn, padding: '1px 6px', fontSize: 11, lineHeight: '16px', textDecoration: 'none', display: 'inline-block' },
                title: t('detailHint'),
                onClick: (event) => event.stopPropagation(),
              }, t('detail'))
            : null,
          h('span', { style: S.pill },
            quotaSummary !== undefined
              ? quotaSummary
              : activeAccounts.length > 1
                ? activeAccounts.length + ' ' + t('accountsUnit')
                : (known.length > 0 ? formatCredit(total) + ' ' + t('creditUnit') : t('unknown'))),
          // claim: 'none' 的平台（豆包、Trae 国际版）没有签到这回事，报「已签到 0/1」
          // 等于凭空给它记一次未签。行内徽章对这类行显示的是「不支持」，两处必须一致。
          seed.claim === 'none'
            ? null
            : seed.claim === 'app'
            ? null
            : (statusKnown
              ? h('span', { style: checked >= activeAccounts.length && activeAccounts.length > 0 ? S.ok : S.warn }, t('checkedIn') + ' ' + checked + '/' + activeAccounts.length)
              : (pending ? h('span', { style: S.warn }, t('pendingRefresh')) : null)),
          h('span', { style: S.spacer }),
          state.at ? h('span', { style: S.muted }, formatAgo(state.at)) : h('span', { style: S.muted }, t('neverUpdated')),
          h('select', {
            style: S.select,
            value: String(interval),
            onClick: (event) => event.stopPropagation(),
            onChange: (event) => onInterval(seed.id, Number(event.target.value)),
            title: t('interval'),
          }, INTERVALS.map((entry) =>
            h('option', { key: entry.ms, value: String(entry.ms) }, entry.ms === 0 ? t('manual') : entry.label))),
          h('button', {
            style: S.iconBtn,
            onClick: (event) => { event.stopPropagation(); onRefresh(seed.id, event.altKey, true) },
            disabled: state.status === 'loading',
            title: 'Alt+click 显示原始返回',
          }, state.status === 'loading' ? t('refreshing') : t('refreshOne')),
        ),
        state.error ? h('div', { style: { padding: '0 12px 8px 34px' } }, h('span', { style: S.err }, t('readFailed') + ': ' + state.error)) : null,
        seed.note ? h('div', { style: S.platformNote }, t(seed.note)) : null,
        state.notice ? h('div', { style: { padding: '0 12px 8px 34px' } },
          h('span', {
            style: state.notice.charAt(0) === '+' ? S.ok
              : (state.notice === 'already-claimed' ? S.muted
                : (state.notice.slice(0, 8) === 'delayed:' ? S.warn : S.muted)),
          }, state.notice.charAt(0) === '+' ? state.notice
            : (state.notice === 'already-claimed' ? t('alreadyClaimed')
              : (state.notice === VENDOR_CANCELED ? t('qoderCanceled')
                : (state.notice.slice(0, 8) === 'delayed:'
                  ? t('claimDelayed') + ' · ' + state.notice.slice(8)
                  : state.notice)))),
        ) : null,
        collapsed ? null : h('div', { style: S.rows },
          accounts.length === 0
            ? h('div', { style: { ...S.row, ...S.rowFirst } }, h('span', { style: S.muted }, noAccountText(seed, t)))
            : accounts.map((row, index) => h(AccountLine, {
                key: row.accountId + ':' + index,
                seed, row, t, state, index, onClaim, providerChecked, pending, auto,
                onLinkOpen,
                observed: hasEvidenceOf(row, seed, ledger, historyMap, auto),
                done: isDone(row),
                move: dailyMoveOf(historyMap, seed.id, ledger, row.accountId),
                ledgerEntry: ledgerOf(row.accountId) || null,
              })),
          (history && history.length > 0) ? h('div', { style: S.historyRow },
            h('span', { style: S.historyLabel }, t('history')),
            history.map((entry, index) => {
              const prev = index > 0 ? history[index - 1] : null
              const delta = prev && typeof entry.total === 'number' && typeof prev.total === 'number'
                ? entry.total - prev.total
                : undefined
              return h('span', { key: entry.date, style: S.historyChip },
                entry.date.slice(5) + '  ' + formatCredit(entry.total)
                  + (typeof delta === 'number' ? ' (' + (delta >= 0 ? '+' : '') + formatCredit(delta) + ')' : ''),
              )
            }),
          ) : null,
          state.diag ? h('pre', { style: S.diag }, JSON.stringify(state.diag, null, 1).slice(0, 2000)) : null,
        ),
      )
    }

    function AccountLine(props) {
      const { seed, row, t, state, index, onClaim, done, pending, ledgerEntry, move, auto, observed, onLinkOpen } = props
      // Only a measured increase counts as a completed check-in. A claim call
      // that answered "ok" while the balance stayed flat is reported as such.
      const verifiedDelta =
        ledgerEntry && typeof ledgerEntry.delta === 'number' && ledgerEntry.delta > 0
          ? ledgerEntry.delta
          : undefined
      const confirmed = done === true
      // "Nothing observed" ≠ "did not arrive". A first-day install has no baseline
      // to compare against, so the row must say 待确认 instead of asserting a miss.
      const sawSomething = observed === true
      let badge = null
      if (seed.claim === 'none') badge = h('span', { style: S.muted }, t('notSupported'))
      // 签到在客户端里做：能判「今天有没有进账」就给结论，判断依据与其它平台同一套
      // （余额真的涨了 / 上游说已签），判不出来就是待确认，不硬说「未签」。
      else if (seed.claim === 'app') badge = confirmed
        ? h('span', { style: S.ok }, t('checkedIn'))
        : (sawSomething ? h('span', { style: S.warn }, t('notCheckedIn')) : h('span', { style: S.idle }, t('pendingEvidence')))
      else if (seed.claim === 'once') badge = h('span', { style: S.muted }, t('onceOnly'))
      // 自动发放: said out loud; confirmed by either evidence.
      else if (seed.claim === 'auto') badge = confirmed
        ? h('span', { style: S.ok }, t('autoGranted'))
        : (sawSomething ? h('span', { style: S.idle }, t('autoPending')) : h('span', { style: S.idle }, t('pendingEvidence')))
      // 不能手动领取（网页端领）: same rule, its own wording.
      else if (seed.claim === 'link') badge = confirmed
        ? h('span', { style: S.ok }, t('linkGranted'))
        : (sawSomething ? h('span', { style: S.idle }, t('linkPending')) : h('span', { style: S.idle }, t('pendingEvidence')))
      else if (row.needLogin) badge = h('span', { style: S.warn }, t('needLogin'))
      else if (pending && confirmed !== true) badge = h('span', { style: S.warn }, t('pendingRefresh'))
      else if (row.actionRequired) badge = h('span', { style: S.warn }, t('actionRequired'))
      else if (confirmed) badge = h('span', { style: S.ok }, t('checkedIn'))
      else if (sawSomething) badge = h('span', { style: S.warn }, t('notCheckedIn'))
      else badge = h('span', { style: S.idle }, t('pendingEvidence'))

      // Split the pools: Loomy 永久 / 每日赠送, Raccoon 奖励 / 每日, and show that a
      // daily pool dies at 24:00 today instead of implying it can be saved.
      const pools = (row.packages || []).filter((entry) =>
        typeof entry.remaining === 'number' && typeof entry.name === 'string' && entry.name.length > 0)
      const formatPool = (entry) => {
        const isDaily = /每日|daily/i.test(entry.name)
        const quota = isDaily && typeof seed.dailyQuota === 'number' ? '/' + seed.dailyQuota : ''
        return entry.name + ' ' + formatCredit(entry.remaining) + quota
      }
      const dailyPack = pools.find((entry) => /每日|daily/i.test(entry.name))
      const others = pools.filter((entry) => entry !== dailyPack)
      const parts = []
      // One non-daily pool only when it is unambiguous (Loomy 永久 / Raccoon
      // 奖励). A vendor with many packs (Trae) gets no list at all — just the
      // expiry date, which is what the row is asked to show.
      if (others.length === 1) parts.push(formatPool(others[0]))
      else if (others.length > 1 && dailyPack !== undefined) parts.push(formatPool(others[0]))
      if (dailyPack) parts.push(formatPool(dailyPack) + t(seed.dailyNote || 'expiresToday'))
      // Bucket breakdown (CodeArts: never-expiring `basic`, cycle-bound `bonus`,
      // and the part of it written off on `periodEnd`). These are not packs, so
      // they never enter the expiry radar — they only explain the row's total.
      for (const pool of row.pools || []) {
        const bucket = pool.key === 'basic'
          ? t('permanentPool')
          : (pool.key === 'bonus' ? t('expiringPool') : t('cycleExpiringPool'))
        parts.push(bucket + ' ' + formatExact(pool.remaining))
      }
      // The evidence, in the row itself: a confirmed day has to be able to show
      // what moved. Shows `net` (today's balance vs the start of the day) rather
      // than the peak used for the verdict, because that is the number a person
      // compares; `+` is a grant, a negative number is usage.
      const shownMove = move && typeof move.net === 'number' ? move.net : (move && move.delta)
      if (typeof shownMove === 'number' && shownMove !== 0) {
        parts.push(t('todayMove') + ' ' + (shownMove > 0 ? '+' : '') + formatExact(shownMove))
      }
      if (typeof row.streakDays === 'number' && row.streakDays > 0) parts.push(t('streak') + ' ' + row.streakDays + ' ' + t('dayUnit'))
      if (row.expiry) parts.push(t('expiry') + ' ' + row.expiry)
      const expiryText = parts.length > 0
        ? parts.join(' · ')
        : (seed.claim === 'auto'
          ? t(seed.autoNote || 'autoDaily')
          : '')

      return h('div', { style: { ...S.row, ...(index === 0 ? S.rowFirst : {}) } },
        h('div', { style: S.acct },
          h('div', null, row.nickname),
          expiryText ? h('div', { style: S.acctSub }, expiryText) : null,
          (row.errorKey || row.error)
            ? h('div', { style: S.err }, row.errorKey ? t(row.errorKey) : row.error)
            : null,
        ),
        h('span', { style: S.spacer }),
        h('span', { style: S.credit }, formatCredit(row.credit)),
        h('span', { style: S.muted }, t('creditUnit')),
        verifiedDelta ? h('span', { style: S.ok }, '+' + formatCredit(verifiedDelta)) : null,
        h('span', { style: { width: 74, textAlign: 'right' } }, badge),
        seed.claim === 'app'
          // 签到按钮保留，行为是「唤起本机客户端」，签到在那边完成。
          // 页面自己跳 `doubao://` 会被渲染层拦掉（Electron 的 will-navigate 只放行
          // http(s)），所以改由 Host 去启动：POST 一个白名单 key，Host 用 `start` 打开。
          ? h('button', {
              style: { ...S.iconBtn, width: 74, textAlign: 'center' },
              title: t('openAppHint'),
              onClick: async (event) => {
                event.stopPropagation()
                try {
                  await fetchWithDeadline('/plugins/dsh-cyberegg/launch', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ app: seed.appKey }),
                  })
                } catch { /* 打不开时这一行没有别的可用手段，保持静默 */ }
              },
            }, t('openApp'))
          : seed.claim === 'none'
          ? h('span', { style: { ...S.iconBtn, opacity: 0.4, cursor: 'default', width: 62, textAlign: 'center' } }, t('notSupported'))
          : seed.claim === 'once'
          ? h('span', { style: { ...S.iconBtn, opacity: 0.4, cursor: 'default', width: 62, textAlign: 'center' } }, t('claim'))
          : seed.claim === 'link'
          ? h('a', {
              href: seed.link,
              target: '_blank',
              rel: 'noopener noreferrer',
              title: t('linkPinHint'),
              // Pin the balance we can see *before* the browser leaves. Coming
              // back and refreshing then compares against it, which is the only
              // way a claim made on the vendor's site can be proven.
              onClick: () => { if (onLinkOpen) onLinkOpen(seed.id, row) },
              style: {
                ...S.iconBtn, width: 74, textAlign: 'center', textDecoration: 'none',
                display: 'inline-block', boxSizing: 'border-box',
              },
            }, t('openWeb'))
          : seed.claim === 'auto'
          ? h('span', { style: { ...S.iconBtn, opacity: 0.4, cursor: 'default', width: 62, textAlign: 'center' } }, t('autoTag'))
          : (() => {
              const locked = ((seed.id === 'workbuddy' || seed.id === 'workbuddyglobal') && row.current !== true) || row.needLogin === true
              const disabled = state.claiming || locked
              return h('button', {
                style: { ...S.iconBtn, width: 62, ...(disabled && !state.claiming ? { opacity: 0.45, cursor: 'not-allowed' } : null) },
                disabled,
                title: locked ? t('currentOnly') : undefined,
                onClick: () => onClaim(seed.id, row),
              }, state.claiming ? t('claiming') : t('claim'))
            })(),
      )
    }

    /**
     * One line for a platform that answered with zero accounts. When the row is
     * read through a third-party plugin, the place to fix it is that plugin's
     * own settings — saying only "没有账号" sends the user hunting in the wrong
     * panel. A row whose package is missing never reaches here: it renders the
     * MissingDeps card instead, which already names the package.
     */
    function noAccountText(seed, t) {
      if (seed.needs) {
        return t('noAccountBindPrefix') + ' ' + seed.needs + ' ' + t('noAccountBindSuffix')
      }
      if (seed.kind === 'mobileclaw') return t('noAccountMobileclaw')
      return t('noAccount')
    }

    /**
     * One consolidated notice per missing package, never one per platform: the
     * same 404 would otherwise repeat six times for dsh-our-free-model.
     */
    function MissingDeps(props) {
      const { t, groups } = props
      if (!groups || groups.length === 0) return null
      return h('div', null,
        groups.map((group) => {
          const dep = DEPENDENCIES[group.dep] || { repo: '', install: '' }
          return h('div', { key: group.dep, style: S.missingCard },
            h('div', { style: S.missingHead },
              h('span', { style: S.missingTitle }, t('missingTitle') + ' ' + group.dep),
            ),
            h('div', { style: S.missingBody },
              t('missingBody') + ' ' + group.platforms.join(' / ')),
            h('div', { style: S.missingCmd },
              h('code', { style: S.missingCode }, dep.install)),
            h('div', { style: S.missingFoot },
              dep.repo
                ? h('a', {
                    href: dep.repo,
                    target: '_blank',
                    rel: 'noopener noreferrer',
                    style: S.newsLink,
                  }, t('missingRepo'))
                : null,
              h('span', { style: S.newsNote }, t('missingProfileHint')),
            ),
          )
        }),
      )
    }

    function ExpiryBar(props) {
      const { t, expiry } = props
      const [open, setOpen] = useState(false)
      const sumOf = (list) => list.reduce((acc, entry) => acc + (entry.remaining || 0), 0)
      const hasAny = expiry.items.length > 0 || expiry.cycle.length > 0 || expiry.nearest.length > 0
      const head = []
      head.push(t('expiry3') + ' ' + (expiry.items.length > 0 ? formatCredit(sumOf(expiry.items)) : '0'))
      for (const entry of expiry.cycle) {
        head.push(entry.platform + ' ' + t('expiringCycle') + ' ' + formatCredit(entry.remaining)
          + '（' + formatDate(entry.at) + '）')
      }
      return h('div', { style: S.expiryBar },
        h('span', { style: S.newsLabel }, t('expiryTitle')),
        h('span', { style: S.expiryCounts }, head.join('  ·  ')),
        h('span', { style: S.spacer }),
        hasAny
          ? h('button', { style: S.iconBtn, onClick: () => setOpen(!open) },
              open ? t('expiryHide') : t('expiryShow'))
          : null,
        hasAny && open
          ? h('div', { style: S.expiryList },
              expiry.items.length > 0
                ? expiry.items.map((entry, index) => h('div', {
                    key: 'in' + index,
                    style: S.expiryRow,
                  },
                    h('span', { style: S.expiryDate }, formatDate(entry.at)),
                    h('span', { style: S.expiryWho }, entry.platform + (entry.account ? ' · ' + entry.account : '')),
                    h('span', { style: S.spacer }),
                    h('span', { style: S.muted }, entry.name),
                    h('span', { style: S.credit }, formatCredit(entry.remaining)),
                  ))
                : h('div', { style: S.expiryRow }, h('span', { style: S.muted }, t('expiry3') + ' 0')),
              expiry.nearest.length > 0
                ? h('div', { style: S.expiryNearestLabel }, t('expiryNearest'))
                : null,
              expiry.nearest.slice(0, 10).map((entry, index) => h('div', {
                key: 'nr' + index,
                style: { ...S.expiryRow, opacity: 0.72 },
              },
                h('span', { style: S.expiryDate }, formatDate(entry.at)),
                h('span', { style: S.expiryWho }, entry.platform + (entry.account ? ' · ' + entry.account : '')),
                h('span', { style: S.spacer }),
                h('span', { style: S.muted }, entry.hasDetail ? '' : t('nearestExpiryOnly')),
                h('span', { style: S.credit }, entry.remaining === undefined ? '—' : formatCredit(entry.remaining)),
              )),
            )
          : null,
      )
    }

    function DashboardPage(props) {
      const { t, backToConversation } = props
      const dash = useDashboard()
      const { platforms, order, prefs, intervalOf, refresh, claim, move, toggleCollapsed, setIntervalFor, toggleHidden, auto, refreshAuto, ledger, history, markLinkBaseline } = dash
      const didInit = useRef(false)
      const dragFrom = useRef(null)
      const [mascotFailed, setMascotFailed] = useState(false)

      useEffect(() => {
        if (didInit.current) return
        didInit.current = true
        refreshAuto()
        for (const id of order) {
          const state = platforms[id]
          if (!state || state.at) continue
          if (prefs.hidden[id] === true) continue
          // A collapsed platform is not on screen; paying an upstream read for
          // it on every open is waste. It loads when the user expands it.
          if (prefs.collapsed[id] === true) continue
          refresh(id)
        }
      }, [order, platforms, refresh, refreshAuto, prefs.collapsed, prefs.hidden])

      useEffect(() => {
        const timer = setInterval(() => {
          for (const id of order) {
            const gap = intervalOf(id)
            if (gap === 0) continue
            if (prefs.hidden[id] === true) continue
            if (prefs.collapsed[id] === true) continue
            const state = platforms[id]
            if (!state.at) continue
            if (Date.now() - state.at >= gap) refresh(id)
          }
        }, 60000)
        return () => clearInterval(timer)
      }, [order, platforms, intervalOf, refresh, prefs.collapsed, prefs.hidden])

      const totals = useMemo(() => {
        let credit = 0
        let already = 0
        let claimable = 0
        let pending = 0
        const missing = []
        for (const id of order) {
          if (prefs.hidden[id] === true) continue
          const state = platforms[id]
          if (!state || state.status === 'idle') continue
          const seed = PLATFORM_SEED.find((entry) => entry.id === id)
          if (!seed) continue
          // Everything that owes something today counts in the denominator —
          // manual buttons, web-page claims and automatic grants alike. Only
          // "nothing to claim" (`none`) and one-off rewards (`once`) stay out.
          // Leaving `auto` and `link` out was why the header could read 8/8 while
          // nine rows were on screen and Raccoon had not arrived.
          const counts = seed.claim !== 'once' && seed.claim !== 'none' && seed.claim !== 'app'
          for (const row of state.accounts || []) {
            if (typeof row.credit === 'number') credit += row.credit
            if (!counts || row.active === false) continue
            claimable++
            if (isRowDone(row, seed, ledger, history, auto)) {
              already++
            } else if (hasEvidenceOf(row, seed, ledger, history, auto)) {
              // Only a row we actually looked at can be called "not arrived".
              // A row with no evidence is 待确认, and listing it here would say
              // "missing" about something never observed.
              if (!missing.includes(seed.label)) missing.push(seed.label)
            } else {
              pending += 1
            }
          }
        }
        // "Baseline ready" means at least one platform has a record from a previous
        // day: only then can today's reading be compared against anything.
        const today = todayKey()
        const baselineReady = Object.keys(history || {})
          .some((key) => (history[key] || []).some((entry) => entry && entry.date !== today))
        return { credit, already, claimable, missing, pending, baselineReady }
      }, [order, platforms, auto, ledger, history, prefs.hidden])

      /**
       * Expiry radar: every dated credit pack across visible platforms, plus a
       * plan-cycle write-off (CodeArts reports one lump sum, not packs).
       */
      const expiry = useMemo(() => {
        const DAY = 86400000
        const now = Date.now()
        const horizon = now + 3 * DAY
        const items = []
        const cycle = []
        const nearest = []
        for (const id of order) {
          if (prefs.hidden[id] === true) continue
          const state = platforms[id]
          if (!state) continue
          const seed = PLATFORM_SEED.find((entry) => entry.id === id)
          const label = seed ? seed.label : id
          for (const row of state.accounts || []) {
            // Group this account's live packs by expiry day: a row's "expires on
            // X" means the packs that actually die on X, never the whole balance.
            const byDay = new Map()
            for (const pkg of row.packages || []) {
              if (typeof pkg.expireMs !== 'number' || pkg.expireMs <= now) continue
              const key = formatDate(pkg.expireMs)
              if (!key) continue
              const bucket = byDay.get(key) || { at: pkg.expireMs, remaining: 0, names: [] }
              bucket.remaining += pkg.remaining || 0
              if (pkg.name) bucket.names.push(pkg.name)
              if (pkg.expireMs < bucket.at) bucket.at = pkg.expireMs
              byDay.set(key, bucket)
            }
            const days = [...byDay.entries()]
              .map(([date, bucket]) => ({ date, ...bucket }))
              .sort((left, right) => left.at - right.at)
            for (const day of days) {
              if (day.at > horizon) continue
              items.push({
                platform: label,
                account: row.nickname,
                name: day.names.length > 0 ? [...new Set(day.names)].join(' / ') : '',
                remaining: day.remaining,
                at: day.at,
              })
            }
            const writesOff = typeof row.expiring === 'number' && row.expiring > 0 && row.expiry
            if (writesOff) {
              const at = Date.parse(row.expiry + 'T23:59:59+08:00')
              if (Number.isFinite(at) && at > now) {
                cycle.push({ platform: label, account: row.nickname, remaining: row.expiring, at })
              }
            }
            // Next expiry day for this account, with THAT day's amount. When the
            // upstream gives no per-pack detail, fall back to the owner-reported
            // nearest date and leave the amount unknown — but a cycle write-off
            // already has a real figure, so it must not be reported as "unknown".
            if (days.length > 0) {
              const first = days[0]
              nearest.push({
                platform: label,
                account: row.nickname,
                at: first.at,
                remaining: first.remaining,
                hasDetail: true,
              })
            } else if (!writesOff && row.expiry) {
              const at = Date.parse(row.expiry + 'T00:00:00+08:00')
              if (Number.isFinite(at) && at > now) {
                nearest.push({
                  platform: label,
                  account: row.nickname,
                  at,
                  remaining: undefined,
                  hasDetail: false,
                })
              }
            }
          }
        }
        items.sort((left, right) => left.at - right.at)
        nearest.sort((left, right) => left.at - right.at)
        cycle.sort((left, right) => left.at - right.at)
        return { items, cycle, nearest }
      }, [order, platforms, prefs.hidden, t])

      const missingGroups = useMemo(() => {
        const byDep = new Map()
        for (const id of order) {
          if (prefs.hidden[id] === true) continue
          const state = platforms[id]
          if (!state || !state.missingDependency) continue
          const seed = PLATFORM_SEED.find((entry) => entry.id === id)
          const label = seed ? seed.label : id
          const list = byDep.get(state.missingDependency) || []
          list.push(label)
          byDep.set(state.missingDependency, list)
        }
        return [...byDep.entries()]
          .map(([dep, platforms]) => ({ dep, platforms }))
          .sort((left, right) => left.dep.localeCompare(right.dep))
      }, [order, platforms, prefs.hidden])

      const refreshAll = useCallback(() => {
        refreshAuto()
        for (const id of order) refresh(id, false, true)
      }, [order, refresh, refreshAuto])

      return h('div', { style: S.page },
        mascotFailed
          ? null
          : h('img', {
              src: '/plugins/dsh-cyberegg/mascot',
              alt: '',
              'aria-hidden': true,
              draggable: false,
              style: S.mascotLayer,
              onError: () => setMascotFailed(true),
            }),
        h('div', { style: S.contentLayer },
        h('div', { style: S.headRow },
          h('div', null,
            h('h1', { style: S.title }, t('title')),
            h('p', { style: S.subtitle }, t('subtitle') + '  ·  v9')
          ),
          h('div', { style: { display: 'flex', gap: 8, alignItems: 'center' } },
            /**
             * A plain link, not a fetch. Opening the repo page is the whole
             * action: pressing Star stays a GitHub-side gesture, done by the
             * user in their own session.
             *
             * Staying a link is deliberate, not a shortcut. Actually posting
             * `PUT /user/starred/{owner}/{repo}` needs a PAT, and this package
             * is built on never holding one — the panel half gets no token and
             * the host half only reads what other plugins already wrote. A
             * button that really starred would have to break that.
             */
            h('a', {
              href: 'https://github.com/1015677515/dsh-cyberegg',
              target: '_blank',
              rel: 'noopener noreferrer',
              title: t('starHint'),
              style: {
                ...S.iconBtn,
                display: 'inline-block',
                boxSizing: 'border-box',
                textDecoration: 'none',
              },
            }, t('starRepo')),
            h('button', { style: S.iconBtn, onClick: refreshAll }, t('refreshAll')),
            h('button', { style: S.iconBtn, onClick: backToConversation }, t('back')),
          ),
        ),
        h('div', { style: S.newsBar },
          h('span', { style: S.newsLabel }, t('newsLabel')),
          h('a', {
            href: 'https://freeegg.top',
            target: '_blank',
            rel: 'noopener noreferrer',
            style: S.newsLink,
          }, t('linkFreeegg')),
          h('a', {
            href: 'https://token.pencilai.top/',
            target: '_blank',
            rel: 'noopener noreferrer',
            style: S.newsLink,
          }, t('linkPencil')),
          h('a', {
            href: 'https://yangmao.ai/zh/',
            target: '_blank',
            rel: 'noopener noreferrer',
            style: S.newsLink,
          }, t('linkYangmao')),
          h('span', { style: S.newsNote }, t('newsNote')),
        ),
        h('div', { style: S.summary },
          h('div', { style: S.statCard },
            h('div', { style: S.statLabel }, t('totalCredit')),
            h('div', { style: S.statValue }, formatCredit(totals.credit)),
          ),
          h('div', { style: S.statCard },
            h('div', { style: S.statLabel }, t('todayArrived')),
            h('div', { style: S.statValue }, totals.already + ' / ' + totals.claimable),
            // Name what is missing instead of letting the number alone imply
            // "everything is fine". Capped at three so the card stays one card.
            totals.missing.length > 0
              ? h('div', { style: S.statNote },
                  t('notArrived') + ' ' + totals.missing.slice(0, 3).join(' / ')
                    + (totals.missing.length > 3 ? ' …' : ''))
              : null,
          ),
          h('div', { style: S.statCard },
            h('div', { style: S.statLabel }, t('interval')),
            h('div', { style: S.statValue }, DEFAULT_INTERVAL / HOUR + 'h'),
          ),
        ),
        // A fresh install has no previous reading to compare against, so most rows
        // can only answer 待确认. Say that once, at the top, instead of leaving the
        // user to conclude the checker is broken.
        totals.baselineReady || totals.pending === 0
          ? null
          : h('div', { style: S.baselineNote },
              t('noBaselineNotice') + '（' + totals.pending + ' ' + t('pendingEvidence') + '）'),
        h(ExpiryBar, { t, expiry }),
        h(MissingDeps, { t, groups: missingGroups }),
        order.filter((id) => prefs.hidden[id] !== true).map((id) => {
          const seed = PLATFORM_SEED.find((entry) => entry.id === id)
          if (!seed) return null
          return h(PlatformRow, {
            key: id,
            seed,
            state: platforms[id],
            auto,
            ledger,
            history: history[id] || [],
            // The whole map, not this platform's slice: `dailyMoveOf` reads
            // `history[platformId]`, and handing it the already-flattened array
            // silently made every delta undefined.
            historyMap: history,
            onLinkOpen: markLinkBaseline,
            t,
            interval: intervalOf(id),
            collapsed: prefs.collapsed[id] === true,
            onRefresh: refresh,
            onClaim: claim,
            onInterval: setIntervalFor,
            onCollapse: (id) => {
              const wasCollapsed = prefs.collapsed[id] === true
              toggleCollapsed(id)
              if (wasCollapsed) {
                const state = platforms[id]
                if (!state || !state.at) refresh(id)
              }
            },
            onHide: toggleHidden,
            onDragStart: (from) => { dragFrom.current = from },
            onDrop: (to) => { if (dragFrom.current) move(dragFrom.current, to); dragFrom.current = null },
          })
        }),
        (() => {
          const hiddenIds = order.filter((id) => prefs.hidden[id] === true)
          if (hiddenIds.length === 0) return null
          return h('div', { style: S.hiddenRow },
            h('span', { style: S.muted }, t('hiddenLabel')),
            hiddenIds.map((id) => {
              const seed = PLATFORM_SEED.find((entry) => entry.id === id)
              return h('button', {
                key: id,
                style: S.iconBtn,
                title: t('showAgain'),
                onClick: () => toggleHidden(id),
              }, (seed ? seed.label : id) + ' ↺')
            }),
          )
        })(),
        ),
      )
    }

    const inject = ['slots', 'locale']

    function apply(ctx) {
      const namespace = 'credit-dashboard'
      ctx.effect(
        () => ctx.locale.register(namespace, { zh: ZH, en: EN }),
        'credit-dashboard: copy',
      )
      const t = ctx.locale.bind(namespace)
      const backToConversation = () => {
        try { ctx.get('layout')?.selectPanel?.(null) } catch { /* older shell */ }
      }
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 60,
          label: () => t('tabLabel'),
          locale: namespace,
        }, PanelIcon),
      )
      ctx.slots.inject('main', () =>
        ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: namespace,
          inject: () => ({ t, backToConversation }),
        }, DashboardPage),
      )
    }

    return { inject, apply }
  },
})