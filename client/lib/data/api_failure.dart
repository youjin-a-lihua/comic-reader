/// 统一的错误类型：所有网络/接口异常都翻成中文，UI 直接显示 message。
library;

import 'package:dio/dio.dart';

class ApiFailure implements Exception {
  ApiFailure(this.message, {this.status, this.cause});

  final String message;
  final int? status;
  final Object? cause;

  bool get isUnauthorized => status == 401;

  @override
  String toString() => message;

  static ApiFailure fromDio(DioException e) {
    switch (e.type) {
      case DioExceptionType.connectionTimeout:
        return ApiFailure('连接服务器超时，请检查网络或服务器地址', cause: e);
      case DioExceptionType.sendTimeout:
        return ApiFailure('发送请求超时，请检查网络', cause: e);
      case DioExceptionType.receiveTimeout:
        return ApiFailure('服务器响应超时，请稍后重试', cause: e);
      case DioExceptionType.connectionError:
        return ApiFailure('无法连接服务器，请确认和 NAS 在同一局域网，端口无误', cause: e);
      case DioExceptionType.cancel:
        return ApiFailure('请求已取消', cause: e);
      case DioExceptionType.badCertificate:
        return ApiFailure('服务器证书无效', status: 495, cause: e);
      case DioExceptionType.badResponse:
        final code = e.response?.statusCode;
        final msg = _serverMessage(e.response?.data);
        return ApiFailure(msg ?? '服务器返回错误${code == null ? '' : '（$code）'}', status: code, cause: e);
      case DioExceptionType.transformTimeout:
        return ApiFailure('处理响应超时，请重试', cause: e);
      case DioExceptionType.unknown:
        final inner = e.error?.toString() ?? '';
        if (inner.contains('SocketException') || inner.contains('Connection refused')) {
          return ApiFailure('无法连接服务器，请确认和 NAS 在同一局域网，端口无误', cause: e);
        }
        return ApiFailure('网络异常：${e.message ?? '未知错误'}', cause: e);
    }
  }

  static String? _serverMessage(Object? data) {
    if (data is Map) {
      final err = data['error'] ?? data['message'];
      if (err != null && err.toString().trim().isNotEmpty) return err.toString();
    }
    if (data is String && data.trim().isNotEmpty && data.length < 200) return data.trim();
    return null;
  }

  static ApiFailure fromAny(Object e) {
    if (e is ApiFailure) return e;
    if (e is DioException) return fromDio(e);
    return ApiFailure('出现未知错误：$e', cause: e);
  }
}
