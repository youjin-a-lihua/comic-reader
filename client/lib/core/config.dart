/// 全局常量与应用级配置。
library;

/// 默认服务端地址（NAS 局域网）。用户可在登录页改成别的地址，例如
/// 模拟器访问宿主机用 `http://10.0.2.2:3000`。
const String kDefaultServerUrl = 'http://192.168.1.100:3000';

/// 所有写操作必带的 CSRF 头，服务端缺失即 403。
const String kCsrfHeader = 'X-Requested-With';
const String kCsrfValue = 'comic-reader';

/// 书库每页显示多少个系列（与服务端/网页端一致）。
const int kPageSize = 60;

/// 封面比例，服务端封面统一 30:41。
const double kCoverAspect = 30 / 41;
