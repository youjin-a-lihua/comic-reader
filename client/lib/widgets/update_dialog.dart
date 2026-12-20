/// Wenku8 档案风应用内更新弹窗：展示版本号/日志、实时下载进度、SHA-256 校验与一键唤起系统安装器。
library;

import 'dart:io';

import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../data/api_failure.dart';
import '../data/app_updater.dart';
import '../data/comic_api.dart';
import '../design/wk_scope.dart';

Future<void> showAppUpdateDialog(
  BuildContext context, {
  required ComicApi api,
  required String currentVersion,
  required ClientReleaseInfo release,
  SharedPreferences? prefs,
  bool isAutoPrompt = false,
}) {
  return showDialog<void>(
    context: context,
    barrierDismissible: false,
    builder: (_) => _AppUpdateDialog(
      api: api,
      currentVersion: currentVersion,
      release: release,
      prefs: prefs,
      isAutoPrompt: isAutoPrompt,
    ),
  );
}

class _AppUpdateDialog extends StatefulWidget {
  const _AppUpdateDialog({
    required this.api,
    required this.currentVersion,
    required this.release,
    this.prefs,
    this.isAutoPrompt = false,
  });

  final ComicApi api;
  final String currentVersion;
  final ClientReleaseInfo release;
  final SharedPreferences? prefs;
  final bool isAutoPrompt;

  @override
  State<_AppUpdateDialog> createState() => _AppUpdateDialogState();
}

class _AppUpdateDialogState extends State<_AppUpdateDialog> {
  CancelToken? _cancelToken;
  bool _downloading = false;
  double _progress = 0;
  String? _statusText;
  String? _error;
  File? _readyApk;
  bool _needPermission = false;

  @override
  void dispose() {
    _cancelToken?.cancel();
    super.dispose();
  }

  String _formatSize(int bytes) {
    if (bytes <= 0) return '';
    return '${(bytes / 1048576).toStringAsFixed(1)} MB';
  }

  Future<void> _startOrInstall() async {
    if (_downloading) return;

    // 已下载并校验过（例如刚从系统“允许安装未知应用”返回）直接安装，不重复下载
    if (_readyApk != null && await _readyApk!.exists()) {
      await _launchInstall(_readyApk!);
      return;
    }

    final token = CancelToken();
    _cancelToken = token;
    setState(() {
      _downloading = true;
      _progress = 0;
      _error = null;
      _needPermission = false;
      _statusText = '正在下载更新包…';
    });

    try {
      final apk = await AppUpdater.downloadAndVerify(
        widget.api,
        widget.release,
        cancelToken: token,
        onProgress: (received, total) {
          if (!mounted) return;
          if (total > 0) {
            final ratio = (received / total).clamp(0.0, 1.0);
            if ((ratio - _progress).abs() >= 0.02 || ratio >= 1.0) {
              setState(() {
                _progress = ratio;
                _statusText = ratio >= 0.99
                    ? '正在校验 SHA-256…'
                    : '正在下载 · ${(ratio * 100).round()}%';
              });
            }
          }
        },
      );
      if (!mounted) return;
      _readyApk = apk;
      setState(() {
        _downloading = false;
        _progress = 1.0;
        _statusText = '校验通过，正在打开安装器…';
      });
      await _launchInstall(apk);
    } on ApiFailure catch (e) {
      if (!mounted) return;
      setState(() {
        _downloading = false;
        _statusText = null;
        _error = e.message;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _downloading = false;
        _statusText = null;
        _error = ApiFailure.fromAny(e).message;
      });
    }
  }

  Future<void> _launchInstall(File apk) async {
    try {
      final outcome = await AppUpdater.installApk(apk);
      if (!mounted) return;
      if (outcome == ApkInstallOutcome.needPermission) {
        setState(() {
          _needPermission = true;
          _statusText = '请在系统设置中允许本应用安装更新，返回后点下方按钮即可安装';
        });
      } else {
        Navigator.of(context).pop();
      }
    } on ApiFailure catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
    }
  }

  void _dismiss() {
    _cancelToken?.cancel();
    if (widget.isAutoPrompt && widget.prefs != null) {
      widget.prefs!.setString(AppUpdater.dismissedVersionKey, widget.release.version);
    }
    Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final t = context.text;
    final sizeLabel = _formatSize(widget.release.size);

    return AlertDialog(
      backgroundColor: c.surface,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(14),
        side: BorderSide(color: c.line),
      ),
      title: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          Text('发现新版本', style: t.sectionTitle),
          const SizedBox(height: 6),
          Wrap(
            spacing: 8,
            runSpacing: 4,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(
                  color: c.accentSoft,
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  'v${widget.currentVersion} → v${widget.release.version}',
                  style: TextStyle(
                    fontSize: 12,
                    fontWeight: FontWeight.w600,
                    color: c.accent,
                  ),
                ),
              ),
              if (sizeLabel.isNotEmpty)
                Text(sizeLabel, style: TextStyle(fontSize: 12, color: c.muted)),
            ],
          ),
        ],
      ),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (widget.release.notes.isNotEmpty)
              Text(
                widget.release.notes,
                style: TextStyle(fontSize: 13.5, height: 1.5, color: c.ink),
              ),
            if (_downloading || _statusText != null) ...[
              const SizedBox(height: 16),
              if (_downloading)
                ClipRRect(
                  borderRadius: BorderRadius.circular(4),
                  child: LinearProgressIndicator(
                    value: _progress > 0.01 ? _progress : null,
                    minHeight: 5,
                    backgroundColor: c.surface2,
                    valueColor: AlwaysStoppedAnimation<Color>(c.accent),
                  ),
                ),
              if (_statusText != null) ...[
                const SizedBox(height: 8),
                Text(_statusText!, style: TextStyle(fontSize: 12, color: c.muted)),
              ],
            ],
            if (_error != null) ...[
              const SizedBox(height: 12),
              Text(_error!, style: TextStyle(fontSize: 12.5, color: c.danger)),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: _dismiss,
          child: Text(_downloading ? '取消' : '稍后再说'),
        ),
        FilledButton(
          onPressed: _downloading ? null : _startOrInstall,
          style: FilledButton.styleFrom(
            backgroundColor: c.accent,
            foregroundColor: c.onAccent,
          ),
          child: Text(_needPermission ? '已授权，立即安装' : (_readyApk != null ? '立即安装' : '立即更新')),
        ),
      ],
    );
  }
}
