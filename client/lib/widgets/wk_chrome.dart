/// 网页端的通用零件：顶栏、底栏 dock、分段控件、胶囊、分页条、图标按钮。
library;

import 'package:flutter/material.dart';

import '../design/wk_scope.dart';

const double kWkTopBarHeight = 51;
const double kWkDockHeight = 53;

/// 顶部 51px 顶栏：左标题（宋体）+ 右侧一排 30×30 图标按钮。
class WkTopBar extends StatelessWidget {
  const WkTopBar({super.key, required this.title, this.actions = const []});

  final String title;
  final List<Widget> actions;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      height: kWkTopBarHeight,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(
        color: c.bg,
        border: Border(bottom: BorderSide(color: c.hairline, width: 0.5)),
      ),
      child: Row(
        children: [
          Expanded(
            child: Text(
              title,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: context.text.pageTitle,
            ),
          ),
          for (final action in actions) ...[const SizedBox(width: 2), action],
        ],
      ),
    );
  }
}

/// 30×30 的图标按钮（网页 .icon-btn）。
class WkIconButton extends StatelessWidget {
  const WkIconButton({
    super.key,
    required this.icon,
    required this.tooltip,
    this.onPressed,
    this.active = false,
  });

  final IconData icon;
  final String tooltip;
  final VoidCallback? onPressed;
  final bool active;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Tooltip(
      message: tooltip,
      waitDuration: const Duration(milliseconds: 400),
      child: InkWell(
        onTap: onPressed,
        borderRadius: BorderRadius.circular(4),
        child: SizedBox(
          width: 30,
          height: 30,
          child: Icon(icon, size: 19, color: active ? c.accent : c.muted),
        ),
      ),
    );
  }
}

/// 圆形头像（网页端 header 最右的蓝底字母）。
class WkAvatar extends StatelessWidget {
  const WkAvatar({super.key, required this.label, this.onTap});

  final String label;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return InkWell(
      onTap: onTap,
      customBorder: const CircleBorder(),
      child: Container(
        width: 30,
        height: 30,
        alignment: Alignment.center,
        decoration: BoxDecoration(color: c.accent, shape: BoxShape.circle),
        child: Text(
          label,
          style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600, color: c.onAccent),
        ),
      ),
    );
  }
}

class WkDockItem {
  const WkDockItem({required this.icon, required this.label});

  final IconData icon;
  final String label;
}

/// 底部 dock：53px + 安全区，半透明纸面 + 顶部发丝线 + 选中滑块。
class WkDock extends StatelessWidget {
  const WkDock({super.key, required this.items, required this.index, required this.onTap});

  final List<WkDockItem> items;
  final int index;
  final ValueChanged<int> onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final bottom = MediaQuery.of(context).padding.bottom;
    return Container(
      padding: EdgeInsets.only(bottom: bottom),
      decoration: BoxDecoration(
        color: c.bg.withValues(alpha: 0.92),
        border: Border(top: BorderSide(color: c.hairline, width: 0.5)),
      ),
      child: SizedBox(
        height: kWkDockHeight,
        child: Row(
          children: [
            for (var i = 0; i < items.length; i++)
              Expanded(
                child: InkWell(
                  onTap: () => onTap(i),
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(items[i].icon, size: 21, color: i == index ? c.accent : c.muted),
                      const SizedBox(height: 3),
                      Text(
                        items[i].label,
                        style: context.text.dockLabel.copyWith(
                          color: i == index ? c.accent : c.muted,
                          fontWeight: i == index ? FontWeight.w600 : FontWeight.w500,
                        ),
                      ),
                    ],
                  ),
                ),
              ),
          ],
        ),
      ),
    );
  }
}

/// 分段控件（网页 .wk-seg：底 #F2F0EC，选中白色 pill）。
class WkSegmented extends StatelessWidget {
  const WkSegmented({
    super.key,
    required this.labels,
    required this.index,
    required this.onChanged,
    this.compact = false,
  });

  final List<String> labels;
  final int index;
  final ValueChanged<int> onChanged;
  final bool compact;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(color: c.surface2, borderRadius: BorderRadius.circular(8)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (var i = 0; i < labels.length; i++)
            GestureDetector(
              behavior: HitTestBehavior.opaque,
              onTap: () => onChanged(i),
              child: AnimatedContainer(
                duration: const Duration(milliseconds: 160),
                curve: Curves.easeOut,
                padding: EdgeInsets.symmetric(horizontal: compact ? 8 : 10, vertical: 5),
                decoration: BoxDecoration(
                  color: i == index ? c.surface : Colors.transparent,
                  borderRadius: BorderRadius.circular(6),
                  boxShadow: i == index ? c.shadowCover : null,
                ),
                child: Text(
                  labels[i],
                  style: TextStyle(
                    fontSize: compact ? 12.5 : 13,
                    height: 1.2,
                    fontWeight: i == index ? FontWeight.w600 : FontWeight.w500,
                    color: i == index ? c.ink : c.muted,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// 小胶囊（作者名 / 标签）。
class WkPill extends StatelessWidget {
  const WkPill({super.key, required this.text, this.icon, this.tint = false});

  final String text;
  final IconData? icon;
  final bool tint;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      padding: EdgeInsets.fromLTRB(icon == null ? 7 : 4, 1.5, 7, 1.5),
      decoration: BoxDecoration(
        color: tint ? c.accentSoft : c.surface2,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          if (icon != null) ...[
            Icon(icon, size: 11, color: tint ? c.accent : c.muted),
            const SizedBox(width: 3),
          ],
          Text(
            text,
            style: (tint ? context.text.tagText : context.text.pillText),
          ),
        ],
      ),
    );
  }
}

/// 分页条（网页 .pager：圆角描边 + 左右箭头 + `1 / 32`）。
class WkPager extends StatelessWidget {
  const WkPager({
    super.key,
    required this.page,
    required this.pageCount,
    required this.onPrevious,
    required this.onNext,
    this.onJump,
  });

  final int page; // 1 起
  final int pageCount;
  final VoidCallback? onPrevious;
  final VoidCallback? onNext;
  final VoidCallback? onJump;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      height: 36,
      decoration: BoxDecoration(
        color: c.surface,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: c.line),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          IconButton(
            onPressed: onPrevious,
            icon: const Icon(Icons.chevron_left, size: 18),
            color: c.muted,
            splashRadius: 16,
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints.tightFor(width: 34, height: 30),
            tooltip: '上一页',
          ),
          GestureDetector(
            onTap: onJump,
            behavior: HitTestBehavior.opaque,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 6),
              child: Text(
                '$page / $pageCount',
                style: TextStyle(fontSize: 13, height: 1.2, color: c.ink, fontFeatures: const [FontFeature.tabularFigures()]),
              ),
            ),
          ),
          IconButton(
            onPressed: onNext,
            icon: const Icon(Icons.chevron_right, size: 18),
            color: c.muted,
            splashRadius: 16,
            padding: EdgeInsets.zero,
            constraints: const BoxConstraints.tightFor(width: 34, height: 30),
            tooltip: '下一页',
          ),
        ],
      ),
    );
  }
}

/// 区块标题行：「立体书架」+「60 / 2702 册」，右侧可放控件。
class WkSectionHead extends StatelessWidget {
  const WkSectionHead({
    super.key,
    required this.title,
    required this.count,
    this.trailing,
  });

  final String title;
  final String count;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.end,
      children: [
        Text(title, style: context.text.sectionTitle),
        const SizedBox(width: 8),
        Padding(padding: const EdgeInsets.only(bottom: 2), child: Text(count, style: context.text.sectionCount)),
        const Spacer(),
        if (trailing != null) trailing!,
      ],
    );
  }
}
