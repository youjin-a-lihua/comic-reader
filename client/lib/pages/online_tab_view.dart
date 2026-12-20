/// 「在线」页签：档案馆风格的在线数据源与同步状态页（对齐 Web v7.5）。
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../design/wk_scope.dart';
import '../state/library.dart';
import '../state/session.dart';
import '../wenku/archive_design.dart';

class OnlineTabView extends ConsumerWidget {
  const OnlineTabView({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final t = context.text;
    final serverUrl = ref.watch(serverUrlProvider);
    final library = ref.watch(libraryControllerProvider);
    final data = library.data;

    final isInitialLoading = library.loading && !library.hasData;
    final hasError = library.error != null;
    final statusColor = hasError ? c.warn : (isInitialLoading ? c.accent : c.ok);
    final statusTitle = hasError
        ? '连接异常'
        : (isInitialLoading ? '正在连接主档案馆…' : '主档案馆连接正常');
    final statusBadge = hasError
        ? 'OFFLINE'
        : (library.refreshing || isInitialLoading ? 'SYNCING' : 'READY');

    return ListView(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 108),
      children: [
        const ArchiveSection(
          title: '本地书库同步',
          code: 'WK-ONLINE',
          subtitle: '手动同步服务端已入库的馆藏与阅读进度',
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
                  Container(
                    width: 10,
                    height: 10,
                    decoration: BoxDecoration(
                      color: statusColor,
                      shape: BoxShape.circle,
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      statusTitle,
                      style: t.rowTitle,
                    ),
                  ),
                  ArchiveCode(statusBadge),
                ],
              ),
              const SizedBox(height: 12),
              Text(serverUrl, style: TextStyle(fontFamily: 'monospace', fontSize: 12.5, color: c.muted)),
              const SizedBox(height: 14),
              Divider(height: 1, color: c.hairline),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(
                    child: _StatCell(label: '馆藏总数', value: '${data?.total ?? 0}'),
                  ),
                  Expanded(
                    child: _StatCell(label: '漫画', value: '${data?.countOf('comic') ?? 0}'),
                  ),
                  Expanded(
                    child: _StatCell(label: '轻小说', value: '${data?.countOf('novel') ?? 0}'),
                  ),
                ],
              ),
              if (data != null && data.version.isNotEmpty) ...[
                const SizedBox(height: 14),
                Text(
                  '索引指纹：${data.version}',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(fontFamily: 'monospace', fontSize: 11, color: c.code),
                ),
              ],
              const SizedBox(height: 16),
              SizedBox(
                width: double.infinity,
                height: 44,
                child: OutlinedButton.icon(
                  onPressed: library.refreshing
                      ? null
                      : () => ref.read(libraryControllerProvider.notifier).load(force: true),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: c.ink,
                    side: BorderSide(color: c.lineStrong),
                    shape: const StadiumBorder(),
                  ),
                  icon: library.refreshing
                      ? SizedBox(
                          width: 16,
                          height: 16,
                          child: CircularProgressIndicator(strokeWidth: 2, color: c.accent),
                        )
                      : Icon(Icons.sync_rounded, size: 18, color: c.accent),
                  label: Text(library.refreshing ? '正在同步书库…' : '立即同步书库索引'),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 16),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: c.surface2,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: c.line),
          ),
          child: Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Icon(Icons.public_rounded, size: 20, color: c.accent),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text('在线图源与网页端功能', style: t.cardTitle),
                    const SizedBox(height: 4),
                    Text(
                      '在线图源与下载任务请在网页端使用；客户端支持手动同步服务端已入库的馆藏与阅读进度。',
                      style: t.meta,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}

class _StatCell extends StatelessWidget {
  const _StatCell({required this.label, required this.value});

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
            fontSize: 18,
            fontWeight: FontWeight.w700,
            color: c.ink,
            fontFeatures: const [FontFeature.tabularFigures()],
          ),
        ),
      ],
    );
  }
}
