/// 设计令牌：与网页端 `public/css/wenku-theme.css` 的 CSS 变量一一对应。
///
/// 命名尽量贴 CSS 变量（--wk-bg / --wk-surface / --wk-ink …），方便对照改。
library;

import 'package:flutter/material.dart';

/// 六套莫奈主色（data-wk-palette，缺省 sea）。
enum WkPalette {
  sea(Color(0xFF2B6CB0), Color(0xFF63B3ED), Color(0xFFCFE0F2)),
  pine(Color(0xFF1F6F54), Color(0xFF5CB896), Color(0xFFC6E3D8)),
  iris(Color(0xFF67588C), Color(0xFF9F90C9), Color(0xFFDDD7EA)),
  carmine(Color(0xFF944A54), Color(0xFFD17D88), Color(0xFFEFD9DB)),
  wheat(Color(0xFF85621E), Color(0xFFC7A352), Color(0xFFEFE6D2)),
  graphite(Color(0xFF3B5978), Color(0xFF7DA3C7), Color(0xFFD6DFE8));

  const WkPalette(this.accent, this.accentDark, this.tint);

  final Color accent;
  final Color accentDark;
  final Color tint;
}

class WkColors {
  const WkColors({required this.dark, required this.palette});

  final bool dark;
  final WkPalette palette;

  Color get accent => dark ? palette.accentDark : palette.accent;
  Color get accentSoft => accent.withValues(alpha: dark ? 0.16 : 0.12);

  Color get bg => dark ? const Color(0xFF121211) : const Color(0xFFFAF9F7);
  Color get surface => dark ? const Color(0xFF1B1B19) : const Color(0xFFFFFFFF);
  Color get surface2 => dark ? const Color(0xFF242320) : const Color(0xFFF2F0EC);
  Color get raised => dark ? const Color(0xFF2D2D2D) : const Color(0xFFEAE8E0);
  Color get raisedHi => dark ? const Color(0xFF383838) : const Color(0xFFE1DED5);

  Color get line => dark ? const Color(0x1AF5F3EE) : const Color(0x17181714);
  Color get lineStrong => dark ? const Color(0x2DF5F3EE) : const Color(0x29181714);
  Color get hairline => dark ? const Color(0x14FFFFFF) : const Color(0x16181714);

  Color get ink => dark ? const Color(0xFFF2F0EB) : const Color(0xFF181714);
  Color get muted => dark ? const Color(0xFF9C9990) : const Color(0xFF5F5D57);
  Color get code => dark ? const Color(0xFF8E8E8E) : const Color(0xFF8A8882);

  Color get onAccent => dark ? const Color(0xFF1C1B18) : const Color(0xFFFFFFFF);
  Color get danger => dark ? const Color(0xFFE8756A) : const Color(0xFFC2413A);
  Color get ok => dark ? const Color(0xFF86C581) : const Color(0xFF3F8F5A);
  Color get warn => dark ? const Color(0xFFD9A24A) : const Color(0xFFB7791F);

  Color get glass => dark ? const Color(0xE0242424) : const Color(0xE0FEFDF8);
  Color get glassLine => dark ? const Color(0x14FFFFFF) : const Color(0xBFFFFFFF);

  // 立体书架的纸张/布面
  Color get volFace => dark ? const Color(0xFF242424) : const Color(0xFFFEFDF8);
  Color get volSpine => dark ? const Color(0xFF2D2D2D) : const Color(0xFFF2F0E9);
  Color get volLine => dark ? const Color(0xFF3C3C3C) : const Color(0xFFD8D3C8);
  Color get volPages => dark ? const Color(0xFF2A2A2A) : const Color(0xFFF7F5EF);
  Color get volBlank => dark ? const Color(0xFF0F0F0F) : const Color(0xFF232320);

  List<BoxShadow> get shadowCard => dark
      ? const [
          BoxShadow(color: Color(0x4D000000), offset: Offset(0, 1), blurRadius: 2),
          BoxShadow(color: Color(0x99000000), offset: Offset(0, 10), blurRadius: 24, spreadRadius: -12),
        ]
      : const [
          BoxShadow(color: Color(0x0D1C1B18), offset: Offset(0, 1), blurRadius: 2),
          BoxShadow(color: Color(0x2E1C1B18), offset: Offset(0, 10), blurRadius: 24, spreadRadius: -12),
        ];

  List<BoxShadow> get shadowCover => dark
      ? const [
          BoxShadow(color: Color(0x4D000000), offset: Offset(0, 2), blurRadius: 8),
        ]
      : const [
          BoxShadow(color: Color(0x141C1B18), offset: Offset(0, 2), blurRadius: 8),
        ];

  List<BoxShadow> get shadowDock => dark
      ? const [BoxShadow(color: Color(0x66000000), offset: Offset(0, -6), blurRadius: 24)]
      : const [BoxShadow(color: Color(0x141C1B18), offset: Offset(0, -6), blurRadius: 24)];

  WkColors copyWith({bool? dark, WkPalette? palette}) =>
      WkColors(dark: dark ?? this.dark, palette: palette ?? this.palette);
}

/// 字体：标题用宋体（Android 上落到 Noto Serif CJK），正文用系统无衬线。
const String kWkSerif = 'serif';
const List<String> kWkSerifFallback = ['Noto Serif CJK SC', 'Songti SC', 'STSong'];
const List<String> kWkSansFallback = ['Noto Sans CJK SC', 'PingFang SC', 'Hiragino Sans GB'];

class WkType {
  const WkType(this.c);

  final WkColors c;

  /// 页面大标题（header 里的「漫画」「全库」），22/700 宋体
  TextStyle get pageTitle => TextStyle(
    fontFamily: kWkSerif,
    fontFamilyFallback: kWkSerifFallback,
    fontSize: 22,
    height: 1.15,
    fontWeight: FontWeight.w700,
    color: c.ink,
  );

  /// 区块标题（「立体书架」「全部藏书」），20/700 宋体
  TextStyle get sectionTitle => TextStyle(
    fontFamily: kWkSerif,
    fontFamilyFallback: kWkSerifFallback,
    fontSize: 20,
    height: 1.2,
    fontWeight: FontWeight.w700,
    color: c.ink,
  );

  TextStyle get sectionCount =>
      TextStyle(fontSize: 13, height: 1.2, color: c.muted, fontFeatures: const [FontFeature.tabularFigures()]);

  /// 卡片标题 15/500
  TextStyle get cardTitle => TextStyle(fontSize: 15, height: 1.3, fontWeight: FontWeight.w500, color: c.ink);

  /// 列表行标题 15/600
  TextStyle get rowTitle => TextStyle(fontSize: 15, height: 1.3, fontWeight: FontWeight.w600, color: c.ink);

  /// 次要信息 13
  TextStyle get meta => TextStyle(fontSize: 13, height: 1.35, color: c.muted);

  /// 小字 12
  TextStyle get small => TextStyle(fontSize: 12, height: 1.3, color: c.muted);

  /// 胶囊里的作者名 12/500
  TextStyle get pillText => TextStyle(fontSize: 12, height: 1.3, fontWeight: FontWeight.w500, color: c.muted);

  /// 标签胶囊 11
  TextStyle get tagText => TextStyle(fontSize: 11.5, height: 1.2, fontWeight: FontWeight.w500, color: c.accent);

  /// 底栏文字 10.5
  TextStyle get dockLabel => const TextStyle(fontSize: 10.5, height: 1.1, fontWeight: FontWeight.w500);

  TextStyle get button => TextStyle(fontSize: 14, fontWeight: FontWeight.w600, color: c.ink);
}
