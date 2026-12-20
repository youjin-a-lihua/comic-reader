/// 「我的」页签：账号身份、服务器地址、明暗切换、6 套莫奈主色实时切换、藏书统计、清缓存与退出登录。
library;

import 'package:flutter/material.dart';
import 'package:flutter_cache_manager/flutter_cache_manager.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../adapter/auth_cover.dart';
import '../data/api_failure.dart';
import '../data/app_updater.dart';
import '../data/pdf_cache.dart';
import '../design/wk_scope.dart';
import '../design/wk_tokens.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../wenku/archive_design.dart';
import '../widgets/update_dialog.dart';

class ProfileTabView extends ConsumerStatefulWidget {
  const ProfileTabView({super.key});

  static const List<(WkPalette, String)> _palettes = [
    (WkPalette.sea, '深海蓝'),
    (WkPalette.pine, '松针绿'),
    (WkPalette.iris, '鸢尾紫'),
    (WkPalette.carmine, '胭脂红'),
    (WkPalette.wheat, '麦穗金'),
    (WkPalette.graphite, '石墨灰'),
  ];

  @override
  ConsumerState<ProfileTabView> createState() => _ProfileTabViewState();
}

class _ProfileTabViewState extends ConsumerState<ProfileTabView> {
  String _versionLabel = kAppVersionFallback;
  bool _checkingUpdate = false;

  @override
  void initState() {
    super.initState();
    AppUpdater.getInstalledInfo().then((info) {
      if (mounted) setState(() => _versionLabel = info.versionName);
    });
  }

  Future<void> _checkUpdateManually() async {
    if (_checkingUpdate) return;
    setState(() => _checkingUpdate = true);
    try {
      final api = ref.read(comicApiProvider);
      final prefs = ref.read(sharedPrefsProvider);
      final res = await AppUpdater.checkForUpdate(api);
      if (!mounted) return;
      setState(() => _checkingUpdate = false);
      if (res.hasUpdate && res.latest != null) {
        await showAppUpdateDialog(
          context,
          api: api,
          currentVersion: res.installed.versionName,
          release: res.latest!,
          prefs: prefs,
          isAutoPrompt: false,
        );
      } else {
        final msg = res.latest == null
            ? '当前版本 v${res.installed.versionName}（服务端暂未发布在线更新包）'
            : '当前已是最新版本（v${res.installed.versionName}）';
        ScaffoldMessenger.of(context)
          ..hideCurrentSnackBar()
          ..showSnackBar(SnackBar(content: Text(msg)));
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _checkingUpdate = false);
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text('检查更新失败：${ApiFailure.fromAny(e).message}')));
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final t = context.text;
    final session = ref.watch(sessionProvider);
    final serverUrl = ref.watch(serverUrlProvider);
    final settings = ref.watch(wkSettingsProvider);
    final data = ref.watch(libraryControllerProvider).data;

    final username = session.username ?? '未登录';
    final initial = username.characters.isEmpty ? '?' : username.characters.first.toUpperCase();
    final readingCount = data?.series.where((s) => s.progress != null).length ?? 0;
    final bookmarkedCount =
        data?.series.where((s) => s.items.any((i) => i.bookmarked)).length ?? 0;

    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 108),
      children: [
        const ArchiveSection(title: '读者档案', code: 'WK-PROFILE'),
        const SizedBox(height: 14),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: c.surface,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: c.line),
            boxShadow: c.shadowCard,
          ),
          child: Row(
            children: [
              Container(
                width: 48,
                height: 48,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: c.accentSoft,
                  shape: BoxShape.circle,
                  border: Border.all(color: c.accent.withValues(alpha: 0.4)),
                ),
                child: Text(
                  initial,
                  style: TextStyle(
                    fontFamily: kWkSerif,
                    fontFamilyFallback: kWkSerifFallback,
                    fontSize: 20,
                    fontWeight: FontWeight.w700,
                    color: c.accent,
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            username,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: t.rowTitle,
                          ),
                        ),
                        const SizedBox(width: 8),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                          decoration: BoxDecoration(
                            color: c.accentSoft,
                            borderRadius: BorderRadius.circular(999),
                          ),
                          child: Text(
                            session.isAdmin ? '管理员' : '读者',
                            style: t.tagText,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      serverUrl,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: TextStyle(fontFamily: 'monospace', fontSize: 11.5, color: c.muted),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: c.surface,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: c.line),
            boxShadow: c.shadowCard,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text('暗色纸面', style: t.rowTitle),
                        const SizedBox(height: 2),
                        Text('在温暖纸张与墨夜阅读间切换', style: t.small),
                      ],
                    ),
                  ),
                  Switch(
                    value: settings.dark,
                    activeThumbColor: c.onAccent,
                    activeTrackColor: c.accent,
                    onChanged: (v) => ref.read(wkSettingsProvider.notifier).setDark(v),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              Divider(height: 1, color: c.hairline),
              const SizedBox(height: 14),
              Text('莫奈主色板', style: t.rowTitle),
              const SizedBox(height: 4),
              Text('实时切换全库点缀色、玻璃底板与阅读控件色调', style: t.small),
              const SizedBox(height: 14),
              Wrap(
                spacing: 12,
                runSpacing: 12,
                children: [
                  for (final (palette, label) in ProfileTabView._palettes)
                    _PaletteSwatch(
                      palette: palette,
                      label: label,
                      selected: settings.palette == palette,
                      dark: settings.dark,
                      onTap: () => ref.read(wkSettingsProvider.notifier).setPalette(palette),
                    ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: c.surface,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: c.line),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text('馆藏统计', style: t.rowTitle),
              const SizedBox(height: 12),
              Row(
                children: [
                  Expanded(child: _MiniStat(label: '系列', value: '${data?.series.length ?? 0}')),
                  Expanded(child: _MiniStat(label: '总册数', value: '${data?.total ?? 0}')),
                  Expanded(child: _MiniStat(label: '在读', value: '$readingCount')),
                  Expanded(child: _MiniStat(label: '收藏', value: '$bookmarkedCount')),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Material(
          color: c.surface,
          shape: RoundedRectangleBorder(
            borderRadius: BorderRadius.circular(12),
            side: BorderSide(color: c.line),
          ),
          clipBehavior: Clip.antiAlias,
          child: Column(
            children: [
              ListTile(
                leading: Icon(Icons.system_update_outlined, size: 20, color: c.accent),
                title: Text('检查客户端更新', style: t.cardTitle),
                subtitle: Text('当前版本 v$_versionLabel · 连接服务器在线升级', style: t.small),
                trailing: _checkingUpdate
                    ? SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2, color: c.accent),
                      )
                    : Icon(Icons.chevron_right_rounded, size: 20, color: c.code),
                onTap: _checkingUpdate ? null : _checkUpdateManually,
              ),
              Divider(height: 1, color: c.hairline),
              ListTile(
                leading: Icon(Icons.cleaning_services_outlined, size: 20, color: c.accent),
                title: Text('清除本地缓存', style: t.cardTitle),
                subtitle: Text('释放封面图与阅读临时缓冲', style: t.small),
                trailing: Icon(Icons.chevron_right_rounded, size: 20, color: c.code),
                onTap: () async {
                  clearCoverMemoryCache();
                  await PdfCache.clearAll();
                  await AppUpdater.clearUpdateTemp();
                  try {
                    await DefaultCacheManager().emptyCache();
                  } catch (_) {}
                  if (!context.mounted) return;
                  ScaffoldMessenger.of(context)
                    ..hideCurrentSnackBar()
                    ..showSnackBar(const SnackBar(content: Text('已清除封面与阅读临时缓冲')));
                },
              ),
              Divider(height: 1, color: c.hairline),
              ListTile(
                leading: Icon(Icons.logout_rounded, size: 20, color: c.danger),
                title: Text('退出登录', style: TextStyle(fontSize: 15, fontWeight: FontWeight.w500, color: c.danger)),
                onTap: () async {
                  await ref.read(sessionProvider.notifier).logout();
                },
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _PaletteSwatch extends StatelessWidget {
  const _PaletteSwatch({
    required this.palette,
    required this.label,
    required this.selected,
    required this.dark,
    required this.onTap,
  });

  final WkPalette palette;
  final String label;
  final bool selected;
  final bool dark;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final color = dark ? palette.accentDark : palette.accent;
    return GestureDetector(
      onTap: onTap,
      behavior: HitTestBehavior.opaque,
      child: SizedBox(
        width: 66,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            AnimatedContainer(
              duration: const Duration(milliseconds: 180),
              width: 38,
              height: 38,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: color,
                border: Border.all(
                  color: selected ? c.ink : Colors.transparent,
                  width: 2.2,
                ),
                boxShadow: selected ? c.shadowCover : null,
              ),
              child: selected
                  ? Icon(Icons.check_rounded, size: 18, color: c.onAccent)
                  : null,
            ),
            const SizedBox(height: 6),
            Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: TextStyle(
                fontSize: 11.5,
                fontWeight: selected ? FontWeight.w700 : FontWeight.w500,
                color: selected ? c.ink : c.muted,
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class _MiniStat extends StatelessWidget {
  const _MiniStat({required this.label, required this.value});

  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: TextStyle(fontSize: 11.5, color: c.code)),
        const SizedBox(height: 3),
        Text(
          value,
          style: TextStyle(
            fontSize: 17,
            fontWeight: FontWeight.w700,
            color: c.ink,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}
