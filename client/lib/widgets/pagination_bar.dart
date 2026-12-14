/// 底部分页条：`‹ 第 1 / 46 页 · 共 2777 本 ›`，点中间可跳页。
library;

import 'package:flutter/material.dart';

class PaginationBar extends StatelessWidget {
  const PaginationBar({
    super.key,
    required this.page,
    required this.pageCount,
    required this.firstItem,
    required this.lastItem,
    required this.totalItems,
    required this.onPrevious,
    required this.onNext,
    required this.onJump,
  });

  /// 0 起的页索引。
  final int page;
  final int pageCount;
  final int firstItem;
  final int lastItem;
  final int totalItems;
  final VoidCallback? onPrevious;
  final VoidCallback? onNext;

  /// 点击中间文字时，让用户输入目标页（1 起）。
  final ValueChanged<int> onJump;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return Material(
      color: scheme.surface,
      elevation: 0,
      child: SafeArea(
        top: false,
        child: SizedBox(
          height: 58,
          child: Row(
            children: [
              IconButton(
                onPressed: onPrevious,
                icon: const Icon(Icons.chevron_left),
                tooltip: '上一页',
              ),
              Expanded(
                child: InkWell(
                  onTap: () => _showJumpDialog(context),
                  borderRadius: BorderRadius.circular(8),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Text(
                          '第 ${page + 1} / $pageCount 页',
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: scheme.onSurface,
                          ),
                        ),
                        Text(
                          totalItems == 0
                              ? '暂无内容'
                              : '$firstItem-$lastItem · 共 $totalItems 个系列',
                          style: TextStyle(fontSize: 11, color: scheme.onSurfaceVariant),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              IconButton(
                onPressed: onNext,
                icon: const Icon(Icons.chevron_right),
                tooltip: '下一页',
              ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _showJumpDialog(BuildContext context) async {
    final controller = TextEditingController(text: '${page + 1}');
    final result = await showDialog<int>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('跳到第几页'),
        content: TextField(
          controller: controller,
          keyboardType: TextInputType.number,
          autofocus: true,
          decoration: InputDecoration(
            suffixText: '/ $pageCount',
            helperText: '输入 1-$pageCount',
          ),
          onSubmitted: (value) => Navigator.of(context).pop(int.tryParse(value.trim())),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(), child: const Text('取消')),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(int.tryParse(controller.text.trim())),
            child: const Text('跳转'),
          ),
        ],
      ),
    );
    if (result != null) onJump(result - 1);
  }
}
