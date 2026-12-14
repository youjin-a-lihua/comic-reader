/// 把设计令牌挂到 widget 树上（InheritedWidget），并提供常用小工具。
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../state/session.dart';
import 'wk_tokens.dart';

class WkScope extends InheritedWidget {
  const WkScope({super.key, required this.colors, required this.type, required super.child});

  final WkColors colors;
  final WkType type;

  static WkScope of(BuildContext context) {
    final scope = context.dependOnInheritedWidgetOfExactType<WkScope>();
    assert(scope != null, 'WkScope 缺失：检查是否包在 WkThemeHost 里');
    return scope!;
  }

  @override
  bool updateShouldNotify(WkScope oldWidget) =>
      oldWidget.colors.dark != colors.dark || oldWidget.colors.palette != colors.palette;
}

/// 明暗 + 主色（网页端对应 localStorage 的 fn_comic_theme / fn_wk_palette）。
class WkSettings extends StateNotifier<({bool dark, WkPalette palette})> {
  WkSettings([this._prefs]) : super(_load(_prefs));

  static const String themeKey = 'fn_comic_theme';
  static const String paletteKey = 'fn_wk_palette';

  final SharedPreferences? _prefs;

  static ({bool dark, WkPalette palette}) _load(SharedPreferences? prefs) {
    if (prefs == null) return (dark: false, palette: WkPalette.sea);
    final dark = prefs.getString(themeKey) == 'dark';
    final rawPalette = prefs.getString(paletteKey);
    final palette = WkPalette.values.firstWhere(
      (p) => p.name == rawPalette,
      orElse: () => WkPalette.sea,
    );
    return (dark: dark, palette: palette);
  }

  void setDark(bool dark) {
    state = (dark: dark, palette: state.palette);
    _prefs?.setString(themeKey, dark ? 'dark' : 'light');
  }

  void toggleDark() => setDark(!state.dark);

  void setPalette(WkPalette palette) {
    state = (dark: state.dark, palette: palette);
    _prefs?.setString(paletteKey, palette.name);
  }
}

final wkSettingsProvider = StateNotifierProvider<WkSettings, ({bool dark, WkPalette palette})>(
  (ref) => WkSettings(ref.watch(sharedPrefsProvider)),
);

/// 当前色板：跟随系统亮度（用户手动切换时以手动为准）。
final wkColorsProvider = Provider<WkColors>((ref) {
  final s = ref.watch(wkSettingsProvider);
  return WkColors(dark: s.dark, palette: s.palette);
});

/// 便捷扩展：`context.wk.colors.ink` / `context.wk.type.sectionTitle`
extension WkContext on BuildContext {
  WkScope get wk => WkScope.of(this);
  WkColors get colors => WkScope.of(this).colors;
  WkType get text => WkScope.of(this).type;
}

/// 纸面：整体背景色 + 顶部/底部安全区。
class WkPaper extends StatelessWidget {
  const WkPaper({super.key, required this.child, this.padding = EdgeInsets.zero});

  final Widget child;
  final EdgeInsets padding;

  @override
  Widget build(BuildContext context) {
    return ColoredBox(color: context.colors.bg, child: Padding(padding: padding, child: child));
  }
}
