/**
 * 设备画像（device profile）——**上报给上游的"这是一台什么手机"的唯一来源**
 *
 * ## 为什么需要
 * 上游（`wxxcx.xtotoro.com`）从三处看到"请求来自什么设备"：
 *   ① HTTP `User-Agent` 头（代理 / 直连都要带）；
 *   ② 报文体里的 `phoneInfo`（`getRunBegin` 与 v74 起的 `sunRunExercises` 都是
 *      `brand&model&system` 三段式；v73 及更早的 `sunRunExercises` 因 `||` 优先级 bug 只发 `brand`）；
 *   ③ 报文体里的 `version`（= 微信客户端版本，如 `8.0.50`）。
 *
 * 原先这三处是**各写各的**：UA 透传浏览器 UA、`phoneInfo` 写死 `microsoft&microsoft&Windows 11 x64`、
 * 早操签到甚至直接把 `navigator.userAgent` 当 `phoneInfo` 发出去 —— 三者互相矛盾，
 * 且都指向"Windows PC 微信"（`_mp-analyze/开跑前实测结论.md` 的 9-14 真包就是 PC 微信抓的）。
 * 真实现场是学生在**清晨户外用手机**跑步 ⇒ 设备画像应当同源派生、可选、且像真机。
 *
 * ## 口径（都是可执行判据）
 *   · `phoneInfoBegin` = `brand + "&" + model + "&" + system`（`getRunBegin` 源码逐字拼接）；
 *   · `phoneInfoScore` = `brand&model&system`（v74 起与 `getRunBegin` 同三段式；旧版 `||` bug 已修正）；
 *   · `phoneInfoMornSign` = `brand + "/" + model + "/" + system + " VX:" + wechatVersion`
 *     （早操签到页 `onLoad` 的 `systemInfoStr`，见 `_mp-analyze/v73-mac/extracted_v73/app-service.js`）；
 *   · `version` 一律取 `wechatVersion` —— 必须与本画像 UA 里的 `MicroMessenger/x.y.z` 对得上，
 *     否则"报文说自己 8.0.50、UA 说自己 4.1.12.55"本身就是破绽。
 *
 * ## 选型纪律
 *   · **不要 `google` 品牌 / `mumu` / `virtual` 机型**：厂商小程序 `checkStartRun()` 会弹
 *     「设备环境异常，疑似使用作弊软件！」（`_mp-analyze/深挖/C-风控与人脸.md` §3）；
 *   · 机型 + `Build/` 号要成对像真机（同一机型的 Build 号写错一眼假）；
 *   · Windows 预设保留：9-14 那笔被判「有效」的提交就是 PC 微信口径，留作对照与回退。
 *
 * ⚠️ 本文件是**契约层**（零框架依赖）：服务端、`utils/mp`、单测都可直接 import。
 */

/** 设备平台（决定 UA 的形态与 `phoneInfo` 的品牌口径） */
export type DevicePlatform = 'android' | 'ios' | 'windows'

/** 一份设备画像：三处上报值 + 界面展示用的元数据 */
export interface DeviceProfile {
  /** 稳定 id（存 `localStorage`、随请求头/请求体传给服务端；**不要**改名） */
  id: string
  /** 界面展示名 */
  label: string
  platform: DevicePlatform
  /** `systemInfo.brand`（iOS 真机是 `iPhone`；PC 微信是 `microsoft`） */
  brand: string
  /** `systemInfo.model`（iOS 真机是 `iPhone 15 Pro` 这类） */
  model: string
  /** `systemInfo.system`（如 `Android 14` / `iOS 17.5.1` / `Windows 11 x64`） */
  system: string
  /** 微信客户端版本（=`systemInfo.version`；必须与 UA 里的 `MicroMessenger/x.y.z` 一致） */
  wechatVersion: string
  /** 上游 `User-Agent`（小程序的 UA 带 `MiniProgramEnv/<platform>`） */
  ua: string
  /** 一句话说明（界面提示用） */
  note: string
}

/**
 * 预设画像表。
 *
 * ⚠️ 新增机型时**必须**同时改 `tests/mp/deviceProfile.test.ts` 的口径断言
 * （三段式拼法、UA 与 `wechatVersion` 一致、不得出现 google/mumu/virtual）。
 */
export const DEVICE_PROFILES: readonly DeviceProfile[] = [
  {
    id: 'android-xiaomi-14',
    label: 'Xiaomi 14（Android 14）',
    platform: 'android',
    brand: 'Xiaomi',
    model: '23127PN0CC',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; 23127PN0CC Build/UKQ1.230804.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '默认画像。小米 14 是校园里很常见的机型，Build 号与 Android 14 配对。',
  },
  {
    id: 'android-xiaomi-13',
    label: 'Xiaomi 13（Android 13）',
    platform: 'android',
    brand: 'Xiaomi',
    model: '2211133C',
    system: 'Android 13',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 13; 2211133C Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '上一代小米旗舰（Android 13）。',
  },
  {
    id: 'android-redmi-k70',
    label: 'Redmi K70（Android 14）',
    platform: 'android',
    brand: 'Redmi',
    model: '23113RKC6C',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; 23113RKC6C Build/UKQ1.231003.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '红米 K 系列：学生群体保有量最大的价位段。',
  },
  {
    id: 'android-huawei-p40pro',
    label: 'HUAWEI P40 Pro（Android 12）',
    platform: 'android',
    brand: 'HUAWEI',
    model: 'ELS-AN00',
    system: 'Android 12',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 12; ELS-AN00 Build/HUAWEIELS-AN00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '华为老旗舰（鸿蒙仍报 Android 12 口径）。',
  },
  {
    id: 'android-honor-magic5',
    label: 'HONOR Magic5 Pro（Android 13）',
    platform: 'android',
    brand: 'HONOR',
    model: 'PGT-AN10',
    system: 'Android 13',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 13; PGT-AN10 Build/HONORPGT-AN10; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '荣耀 Magic 系列。',
  },
  {
    id: 'android-oppo-findx7',
    label: 'OPPO Find X7（Android 14）',
    platform: 'android',
    brand: 'OPPO',
    model: 'PHZ110',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; PHZ110 Build/TP1A.220905.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: 'OPPO 旗舰（ColorOS 14）。',
  },
  {
    id: 'android-vivo-x100',
    label: 'vivo X100（Android 14）',
    platform: 'android',
    brand: 'vivo',
    model: 'V2309A',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; V2309A Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: 'vivo 旗舰（OriginOS 4）。',
  },
  {
    id: 'android-samsung-s23',
    label: 'Samsung Galaxy S23（Android 14）',
    platform: 'android',
    brand: 'samsung',
    model: 'SM-S9110',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; SM-S9110 Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '三星国行（品牌串是小写 `samsung`，与真机 `systemInfo.brand` 一致）。',
  },
  {
    id: 'ios-iphone-15-pro',
    label: 'iPhone 15 Pro（iOS 17.5.1）',
    platform: 'ios',
    brand: 'iPhone',
    model: 'iPhone 15 Pro',
    system: 'iOS 17.5.1',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x1800323c) NetType/WIFI Language/zh_CN MiniProgramEnv/iOS',
    note: 'iOS 口径：UA 不含 MMWEBID，`phoneInfo` 用 `iPhone` 品牌。',
  },
  {
    id: 'android-xiaomi-15',
    label: 'Xiaomi 15（Android 15）',
    platform: 'android',
    brand: 'Xiaomi',
    model: '24129PN74C',
    system: 'Android 15',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 15; 24129PN74C Build/AQ3A.240912.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '小米 15（Android 15 / HyperOS 2）。',
  },
  {
    id: 'android-redmi-note13pro',
    label: 'Redmi Note 13 Pro（Android 13）',
    platform: 'android',
    brand: 'Redmi',
    model: '2312DRAABC',
    system: 'Android 13',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 13; 2312DRAABC Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '红米 Note 系列：千元档学生机。',
  },
  {
    id: 'android-huawei-mate60pro',
    label: 'HUAWEI Mate 60 Pro（Android 12）',
    platform: 'android',
    brand: 'HUAWEI',
    model: 'ALN-AL00',
    system: 'Android 12',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 12; ALN-AL00 Build/HUAWEIALN-AL00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '华为 Mate 系列（鸿蒙仍报 Android 12 口径）。',
  },
  {
    id: 'android-honor-x50',
    label: 'HONOR X50（Android 13）',
    platform: 'android',
    brand: 'HONOR',
    model: 'ALI-AN00',
    system: 'Android 13',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 13; ALI-AN00 Build/HONORALI-AN00; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '荣耀 X 系列：线下销量很高的中端机。',
  },
  {
    id: 'android-oppo-reno12',
    label: 'OPPO Reno12（Android 14）',
    platform: 'android',
    brand: 'OPPO',
    model: 'PJV110',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; PJV110 Build/TP1A.220905.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: 'OPPO Reno 系列（校园里很常见）。',
  },
  {
    id: 'android-vivo-y100',
    label: 'vivo Y100（Android 14）',
    platform: 'android',
    brand: 'vivo',
    model: 'V2313A',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; V2313A Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: 'vivo Y 系列（中端走量机型）。',
  },
  {
    id: 'android-oneplus-12',
    label: 'OnePlus 12（Android 14）',
    platform: 'android',
    brand: 'OnePlus',
    model: 'PJD110',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; PJD110 Build/UKQ1.230924.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '一加旗舰（ColorOS 14）。',
  },
  {
    id: 'android-samsung-a54',
    label: 'Samsung Galaxy A54（Android 14）',
    platform: 'android',
    brand: 'samsung',
    model: 'SM-A5460',
    system: 'Android 14',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 14; SM-A5460 Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: '三星 A 系列（品牌串为小写 `samsung`，与真机 systemInfo.brand 一致）。',
  },
  {
    id: 'android-realme-gtneo5',
    label: 'realme GT Neo5（Android 13）',
    platform: 'android',
    brand: 'realme',
    model: 'RMX3706',
    system: 'Android 13',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (Linux; Android 13; RMX3706 Build/TKQ1.221114.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260083 MMWEBSDK/20240501 MMWEBID/5421 MicroMessenger/8.0.50.2701(0x28003253) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64 MiniProgramEnv/android',
    note: 'realme 性能向机型。',
  },
  {
    id: 'ios-iphone-16pro',
    label: 'iPhone 16 Pro（iOS 18.1）',
    platform: 'ios',
    brand: 'iPhone',
    model: 'iPhone 16 Pro',
    system: 'iOS 18.1',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x1800323c) NetType/WIFI Language/zh_CN MiniProgramEnv/iOS',
    note: '最新 iPhone（iOS 18）。',
  },
  {
    id: 'ios-iphone-14',
    label: 'iPhone 14（iOS 17.5.1）',
    platform: 'ios',
    brand: 'iPhone',
    model: 'iPhone 14',
    system: 'iOS 17.5.1',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x1800323c) NetType/WIFI Language/zh_CN MiniProgramEnv/iOS',
    note: 'iPhone 14（iOS 17）。',
  },
  {
    id: 'ios-iphone-se3',
    label: 'iPhone SE（第 3 代，iOS 16.6）',
    platform: 'ios',
    brand: 'iPhone',
    model: 'iPhone SE (3rd generation)',
    system: 'iOS 16.6',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x1800323c) NetType/WIFI Language/zh_CN MiniProgramEnv/iOS',
    note: '小屏 iPhone（iOS 16）。',
  },
  {
    id: 'ios-iphone-13',
    label: 'iPhone 13（iOS 16.6）',
    platform: 'ios',
    brand: 'iPhone',
    model: 'iPhone 13',
    system: 'iOS 16.6',
    wechatVersion: '8.0.50',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.50(0x1800323c) NetType/WIFI Language/zh_CN MiniProgramEnv/iOS',
    note: '较老的 iPhone（iOS 16）。',
  },
  {
    id: 'windows-pc-wechat',
    label: 'Windows PC 微信（9-14 真包口径）',
    platform: 'windows',
    brand: 'microsoft',
    model: 'microsoft',
    system: 'Windows 11 x64',
    wechatVersion: '4.1.12.55',
    ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/107.0.0.0 Safari/537.36 MicroMessenger/4.1.12.55(0x28003253) NetType/WIFI MiniProgramEnv/Windows WindowsWechat',
    note: '9-14 那笔被判「有效」的提交就是这套口径（PC 微信抓包）。留作对照/回退——清晨户外跑步显示 PC 设备本身是可被追问的特征。',
  },
] as const

/** 默认画像 id（新装 / 读不到存储时用它） */
export const DEFAULT_DEVICE_PROFILE_ID = 'android-xiaomi-14'

/** 随请求传画像 id 的请求头名（代理据此决定上游 UA；见 `server/api/mp/[...slug].ts`） */
export const MP_DEVICE_HEADER = 'x-mp-device'

/** 按 id 取画像；id 缺失/未知一律回落默认画像（**绝不抛错** —— 画像坏了也不能挡住提交） */
export function resolveDeviceProfile(id?: string | null): DeviceProfile {
  const key = String(id ?? '').trim()
  if (!key) return DEVICE_PROFILES.find((p) => p.id === DEFAULT_DEVICE_PROFILE_ID) ?? DEVICE_PROFILES[0]!
  return DEVICE_PROFILES.find((p) => p.id === key) ?? DEVICE_PROFILES.find((p) => p.id === DEFAULT_DEVICE_PROFILE_ID) ?? DEVICE_PROFILES[0]!
}

/** `getRunBegin` 的 `phoneInfo`：`brand&model&system` 三段式（源码逐字拼接） */
export function phoneInfoBeginOf(profile: DeviceProfile): string {
  return `${profile.brand}&${profile.model}&${profile.system}`
}

/** `sunRunExercises` 的 `phoneInfo`：v74 起为 `brand&model&system` 三段式（与 getRunBegin 同口径） */
export function phoneInfoScoreOf(profile: DeviceProfile): string {
  return `${profile.brand}&${profile.model}&${profile.system}`
}

/** 早操签到的 `phoneInfo`：`brand/model/system VX:version`（morningSign 页 `onLoad` 的 `systemInfoStr`） */
export function phoneInfoMornSignOf(profile: DeviceProfile): string {
  return `${profile.brand}/${profile.model}/${profile.system} VX:${profile.wechatVersion}`
}

/**
 * **客户端进程内**的当前画像 id（服务端有自己的拷贝，别依赖它）。
 *
 * 为什么要有这个模块级状态：`src/wrappers/MpApiWrapper.ts` 是零 Nuxt 依赖的契约层，
 * 拿不到 composable；而"每个请求都带 `x-mp-device` 头"是全局口径。
 * 由 `plugins/device-profile.client.ts` 在启动时 `setActiveDeviceProfileId()`，
 * 界面改动时再调一次（两处都幂等）。
 *
 * ⚠️ 服务端**不要**读它（多请求并发下会串画像）；服务端一律从请求头/请求体取 id。
 */
let activeProfileId: string = DEFAULT_DEVICE_PROFILE_ID

/** 读客户端当前画像 id（服务端不依赖） */
export function getActiveDeviceProfileId(): string {
  return activeProfileId
}

/** 设客户端当前画像 id（非法 id 回落默认；幂等） */
export function setActiveDeviceProfileId(id?: string | null): void {
  activeProfileId = resolveDeviceProfile(id).id
}

/** 取客户端当前画像（= `resolveDeviceProfile(getActiveDeviceProfileId())` 的便捷写法） */
export function getActiveDeviceProfile(): DeviceProfile {
  return resolveDeviceProfile(activeProfileId)
}

/**
 * 这个 id 是不是**画像表里真实存在**的一条（用于判断"用户是否真的选过"）。
 *
 * 判据：空串 / `null` / 表里没有的 id 一律 `false` —— 画像被下线后旧存储值视为"没选过"，
 * 下次进工作台会重新提示（而不是默默用默认值）。未知 id 在 `resolveDeviceProfile` 里仍然回落默认，
 * 两件事互不冲突：**能跑**与**提示用户选**是两条口径。
 */
export function isKnownDeviceProfileId(raw: unknown): boolean {
  const id = String(raw ?? '').trim()
  if (!id) return false
  return DEVICE_PROFILES.some((p) => p.id === id)
}
