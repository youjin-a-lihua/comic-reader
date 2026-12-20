/// 登录页：1:1 复刻网页端 login.html 的文库风纸面（WENKU8 / ARCHIVE）。
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../adapter/auth_cover.dart';
import '../core/config.dart';
import '../data/api_failure.dart';
import '../data/pdf_cache.dart';
import '../design/wk_scope.dart';
import '../design/wk_tokens.dart';
import '../state/session.dart';

class LoginPage extends ConsumerStatefulWidget {
  const LoginPage({super.key});

  @override
  ConsumerState<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends ConsumerState<LoginPage> {
  late final TextEditingController _server;
  final _username = TextEditingController();
  final _password = TextEditingController();

  bool _obscure = true;
  bool _submitting = false;
  bool _remember = true;
  bool _showServer = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _server = TextEditingController(text: ref.read(serverUrlProvider));
    final last = ref.read(sharedPrefsProvider).getString('last.username');
    if (last != null && last.isNotEmpty) _username.text = last;
  }

  @override
  void dispose() {
    _server.dispose();
    _username.dispose();
    _password.dispose();
    super.dispose();
  }

  static bool _isNonPrivateHttpUrl(String raw) {
    final trimmed = raw.trim();
    if (!trimmed.toLowerCase().startsWith('http://')) return false;
    final uri = Uri.tryParse(trimmed);
    final host = uri?.host.toLowerCase() ?? '';
    if (host.isEmpty) return false;
    if (host == 'localhost' || host.startsWith('127.') || host == '::1') {
      return false;
    }
    if (host.startsWith('10.') || host.startsWith('192.168.')) {
      return false;
    }
    final m = RegExp(r'^172\.(\d+)\.').firstMatch(host);
    if (m != null) {
      final second = int.tryParse(m.group(1)!) ?? 0;
      if (second >= 16 && second <= 31) return false;
    }
    return true;
  }

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    final server = _server.text.trim();
    final username = _username.text.trim();
    final password = _password.text;

    if (username.isEmpty || password.isEmpty) {
      setState(() => _error = '请输入用户名和密码');
      return;
    }

    setState(() {
      _submitting = true;
      _error = null;
    });

    try {
      final prevServer = ref.read(serverUrlProvider);
      if (server.isNotEmpty) {
        await ref.read(serverUrlProvider.notifier).update(server);
      }
      final nextServer = ref.read(serverUrlProvider);
      if (nextServer != prevServer) {
        resetCoverUrls();
        await PdfCache.clearAll();
      }
      await ref.read(sessionProvider.notifier).login(username, password);
      if (_remember) {
        await ref.read(sharedPrefsProvider).setString('last.username', username);
      } else {
        await ref.read(sharedPrefsProvider).remove('last.username');
      }
    } on ApiFailure catch (e) {
      if (!mounted) return;
      setState(() => _error = e.message);
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = ApiFailure.fromAny(e).message);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;

    return Scaffold(
      backgroundColor: c.bg,
      body: SafeArea(
        child: Stack(
          children: [
            // 右上角两个圆形开关（设计风格 / 主题），与网页端一致
            Positioned(
              top: 14,
              right: 16,
              child: Row(
                children: [
                  _RoundToggle(icon: Icons.view_agenda_outlined, onTap: _showDesignHint),
                  const SizedBox(width: 8),
                  _RoundToggle(
                    icon: c.dark ? Icons.light_mode_outlined : Icons.dark_mode_outlined,
                    onTap: () => ref.read(wkSettingsProvider.notifier).toggleDark(),
                  ),
                ],
              ),
            ),
            Center(
              child: SingleChildScrollView(
                padding: const EdgeInsets.fromLTRB(16, 40, 16, 24),
                child: Container(
                  width: double.infinity,
                  padding: const EdgeInsets.fromLTRB(28, 30, 28, 22),
                  decoration: BoxDecoration(
                    color: c.surface,
                    borderRadius: BorderRadius.circular(16),
                    boxShadow: c.shadowCard,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      // WENKU8 / ARCHIVE 刊头
                      Row(
                        mainAxisAlignment: MainAxisAlignment.center,
                        children: [
                          Container(
                            width: 30,
                            height: 30,
                            alignment: Alignment.center,
                            decoration: BoxDecoration(
                              color: c.ink,
                              borderRadius: BorderRadius.circular(6),
                            ),
                            child: Text(
                              'W',
                              style: TextStyle(
                                fontFamily: kWkSerif,
                                fontFamilyFallback: kWkSerifFallback,
                                fontSize: 17,
                                fontWeight: FontWeight.w700,
                                color: c.bg,
                              ),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Flexible(
                            child: Text(
                              'WENKU8 / ARCHIVE',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(
                                fontSize: 13,
                                height: 1.2,
                                letterSpacing: 2.4,
                                color: c.muted,
                              ),
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 26),
                      Icon(Icons.view_agenda_outlined, size: 52, color: c.accent),
                      const SizedBox(height: 18),
                      Text(
                        '漫画阅读器',
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontFamily: kWkSerif,
                          fontFamilyFallback: kWkSerifFallback,
                          fontSize: 27,
                          height: 1.2,
                          fontWeight: FontWeight.w700,
                          color: c.ink,
                        ),
                      ),
                      const SizedBox(height: 8),
                      Text(
                        '使用漫画阅读器账号登录',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 13.5, color: c.muted),
                      ),
                      const SizedBox(height: 22),
                      _NasPill(onTap: _showNasHint),
                      const SizedBox(height: 18),
                      _WkField(
                        controller: _username,
                        hint: '用户名',
                        textInputAction: TextInputAction.next,
                      ),
                      const SizedBox(height: 12),
                      _WkField(
                        controller: _password,
                        hint: '密码',
                        obscure: _obscure,
                        onToggleObscure: () => setState(() => _obscure = !_obscure),
                        onSubmitted: (_) => _submit(),
                      ),
                      const SizedBox(height: 10),
                      Row(
                        children: [
                          SizedBox(
                            width: 22,
                            height: 22,
                            child: Checkbox(
                              value: _remember,
                              onChanged: (v) => setState(() => _remember = v ?? true),
                              side: BorderSide(color: c.lineStrong, width: 1.2),
                              activeColor: c.accent,
                              materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            ),
                          ),
                          const SizedBox(width: 8),
                          Expanded(
                            child: Text(
                              '记住用户名',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: TextStyle(fontSize: 13, color: c.muted),
                            ),
                          ),
                          const SizedBox(width: 8),
                          TextButton(
                            onPressed: () => setState(() => _showServer = !_showServer),
                            style: TextButton.styleFrom(
                              minimumSize: Size.zero,
                              padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                              tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                            ),
                            child: Text(
                              '服务器地址',
                              style: TextStyle(fontSize: 12, color: c.code),
                            ),
                          ),
                        ],
                      ),
                      if (_showServer) ...[
                        const SizedBox(height: 8),
                        _WkField(
                          controller: _server,
                          hint: kDefaultServerUrl,
                          keyboardType: TextInputType.url,
                          onChanged: (_) => setState(() {}),
                        ),
                        if (_isNonPrivateHttpUrl(_server.text)) ...[
                          const SizedBox(height: 8),
                          Container(
                            padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                            decoration: BoxDecoration(
                              color: c.warn.withValues(alpha: 0.10),
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: c.warn.withValues(alpha: 0.35)),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Icon(Icons.info_outline_rounded, size: 15, color: c.warn),
                                const SizedBox(width: 6),
                                Expanded(
                                  child: Text(
                                    '提示：公网环境建议使用 HTTPS 连接，明文 HTTP 仅建议在可信局域网内使用。',
                                    style: TextStyle(fontSize: 11.5, height: 1.35, color: c.warn),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                      ],
                      if (_error != null) ...[
                        const SizedBox(height: 14),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                          decoration: BoxDecoration(
                            color: c.danger.withValues(alpha: 0.08),
                            borderRadius: BorderRadius.circular(8),
                          ),
                          child: Row(
                            children: [
                              Icon(Icons.error_outline, size: 16, color: c.danger),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(_error!, style: TextStyle(fontSize: 12.5, color: c.danger)),
                              ),
                            ],
                          ),
                        ),
                      ],
                      const SizedBox(height: 18),
                      SizedBox(
                        height: 50,
                        child: FilledButton(
                          onPressed: _submitting ? null : _submit,
                          style: FilledButton.styleFrom(
                            backgroundColor: c.accent,
                            foregroundColor: c.onAccent,
                            shape: const StadiumBorder(),
                            elevation: 0,
                          ),
                          child: _submitting
                              ? SizedBox(
                                  width: 20,
                                  height: 20,
                                  child: CircularProgressIndicator(strokeWidth: 2, color: c.onAccent),
                                )
                              : Text('一键登录', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w600, color: c.onAccent)),
                        ),
                      ),
                      const SizedBox(height: 16),
                      Text(
                        'Comic Reader · Archive Edition',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 11.5, letterSpacing: 0.6, color: c.code),
                      ),
                    ],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }

  void _showDesignHint() {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(const SnackBar(content: Text('Apple 玻璃风还没做，当前是文库档案风')));
  }

  void _showNasHint() {
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(const SnackBar(content: Text('第一次登录使用网页端注册过的服务端账号即可')));
  }
}

class _RoundToggle extends StatelessWidget {
  const _RoundToggle({required this.icon, required this.onTap});

  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return InkWell(
      onTap: onTap,
      customBorder: const CircleBorder(),
      child: Container(
        width: 36,
        height: 36,
        decoration: BoxDecoration(color: c.ink, shape: BoxShape.circle),
        child: Icon(icon, size: 18, color: c.bg),
      ),
    );
  }
}

class _NasPill extends StatelessWidget {
  const _NasPill({required this.onTap});

  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Container(
        constraints: const BoxConstraints(minHeight: 40),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
        alignment: Alignment.center,
        decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(999)),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            Icon(Icons.key_outlined, size: 15, color: c.muted),
            const SizedBox(width: 6),
            Flexible(
              child: Text(
                '服务端账号登录',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(fontSize: 13, color: c.muted),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _WkField extends StatelessWidget {
  const _WkField({
    required this.controller,
    required this.hint,
    this.obscure = false,
    this.onToggleObscure,
    this.onSubmitted,
    this.onChanged,
    this.keyboardType,
    this.textInputAction,
  });

  final TextEditingController controller;
  final String hint;
  final bool obscure;
  final VoidCallback? onToggleObscure;
  final ValueChanged<String>? onSubmitted;
  final ValueChanged<String>? onChanged;
  final TextInputType? keyboardType;
  final TextInputAction? textInputAction;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 48),
      child: TextField(
        controller: controller,
        obscureText: obscure,
        keyboardType: keyboardType,
        textInputAction: textInputAction,
        onSubmitted: onSubmitted,
        onChanged: onChanged,
        style: TextStyle(fontSize: 14, color: c.ink),
        decoration: InputDecoration(
          hintText: hint,
          hintStyle: TextStyle(fontSize: 14, color: c.code),
          filled: true,
          fillColor: c.surface,
          contentPadding: const EdgeInsets.symmetric(horizontal: 14),
          suffixIcon: onToggleObscure == null
              ? null
              : IconButton(
                  onPressed: onToggleObscure,
                  icon: Icon(obscure ? Icons.visibility_off_outlined : Icons.visibility_outlined,
                      size: 18, color: c.code),
                ),
          border: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: BorderSide(color: c.line, width: 1),
          ),
          enabledBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: BorderSide(color: c.line, width: 1),
          ),
          focusedBorder: OutlineInputBorder(
            borderRadius: BorderRadius.circular(10),
            borderSide: BorderSide(color: c.accent, width: 1.2),
          ),
        ),
      ),
    );
  }
}
