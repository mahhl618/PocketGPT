import { Hono } from 'hono';
import { db, type ApprovalRow, type MessageRow } from '../db.js';
import {
  runApprovedPython,
  type FileExportWidgetPayload,
  type StagedInputFile,
} from '../python-runner.js';
import { deleteVaultFile, writeVaultFile } from '../vault.js';

export const approvalRoutes = new Hono();

function updateMessageApprovalWidget(
  messageId: string | null,
  approvalId: string,
  status: string,
  resultText: string,
  generatedFiles?: string[],
  exportWidgets?: FileExportWidgetPayload[]
) {
  if (!messageId) return;
  const msg = db
    .prepare('SELECT widgets_json FROM messages WHERE id = ?')
    .get(messageId) as Pick<MessageRow, 'widgets_json'> | undefined;
  if (!msg?.widgets_json) return;
  try {
    const widgets = JSON.parse(msg.widgets_json) as Array<Record<string, unknown>>;
    let changed = false;
    for (const w of widgets) {
      if (w.type === 'approval' && w.approvalId === approvalId) {
        w.status = status;
        w.resultText = resultText;
        if (generatedFiles && generatedFiles.length > 0) {
          w.generatedFiles = generatedFiles;
        }
        changed = true;
      }
    }
    if (exportWidgets && exportWidgets.length > 0) {
      for (const ew of exportWidgets) {
        if (!widgets.some((w) => w.type === 'file_export' && w.relPath === ew.relPath)) {
          widgets.push(ew as unknown as Record<string, unknown>);
          changed = true;
        }
      }
    }
    if (changed) {
      db.prepare('UPDATE messages SET widgets_json = ? WHERE id = ?').run(
        JSON.stringify(widgets),
        messageId
      );
    }
  } catch {
    // ignore
  }
}

approvalRoutes.post('/approvals/:id/resolve', async (c) => {
  const id = c.req.param('id');
  const row = db
    .prepare('SELECT * FROM pending_approvals WHERE id = ?')
    .get(id) as unknown as ApprovalRow | undefined;
  if (!row) return c.json({ error: '审批记录不存在' }, 404);
  if (row.status !== 'pending') {
    return c.json({ error: '该操作已处理，无法重复执行', status: row.status }, 400);
  }

  const body = (await c.req.json().catch(() => ({}))) as { decision?: 'approve' | 'reject' };
  const decision = body.decision;
  const now = Date.now();

  if (decision === 'reject') {
    const resultText = '用户已拒绝该操作，未对文件或系统做任何更改。';
    db.prepare(
      'UPDATE pending_approvals SET status = ?, result_json = ?, resolved_at = ? WHERE id = ?'
    ).run('rejected', JSON.stringify({ message: resultText }), now, id);
    updateMessageApprovalWidget(row.message_id, id, 'rejected', resultText);
    return c.json({ ok: true, status: 'rejected', resultText });
  }

  if (decision !== 'approve') {
    return c.json({ error: 'decision 必须为 approve 或 reject' }, 400);
  }

  try {
    const payload = JSON.parse(row.payload_json) as Record<string, string>;

    if (row.action_type === 'vault_update') {
      const saved = writeVaultFile(payload.path, payload.content, { allowOverwrite: true });
      const resultText = `已批准并更新文件：${saved.path}（${saved.sizeBytes} 字节）`;
      db.prepare(
        'UPDATE pending_approvals SET status = ?, result_json = ?, resolved_at = ? WHERE id = ?'
      ).run('executed', JSON.stringify(saved), now, id);
      updateMessageApprovalWidget(row.message_id, id, 'executed', resultText);
      return c.json({ ok: true, status: 'executed', resultText, file: saved });
    }

    if (row.action_type === 'vault_delete') {
      const removed = deleteVaultFile(payload.path);
      const resultText = `已批准并删除文件：${removed.path}`;
      db.prepare(
        'UPDATE pending_approvals SET status = ?, result_json = ?, resolved_at = ? WHERE id = ?'
      ).run('executed', JSON.stringify(removed), now, id);
      updateMessageApprovalWidget(row.message_id, id, 'executed', resultText);
      return c.json({ ok: true, status: 'executed', resultText });
    }

    if (row.action_type === 'run_python') {
      const stagedInputs = Array.isArray(payload.stagedInputs)
        ? (payload.stagedInputs as unknown as StagedInputFile[])
        : [];
      const pyRes = await runApprovedPython(
        payload.code,
        payload.subdir || '03-Exports',
        stagedInputs
      );
      const status = pyRes.ok ? 'executed' : 'failed';
      const parts = [];
      if (pyRes.stdout.trim()) parts.push(`输出：\n${pyRes.stdout.trim()}`);
      if (pyRes.stderr.trim()) parts.push(`错误/日志：\n${pyRes.stderr.trim()}`);
      if (pyRes.generatedFiles.length > 0) {
        parts.push(`生成文件：${pyRes.generatedFiles.join(', ')}`);
      }
      const resultText = parts.join('\n\n') || (pyRes.ok ? '脚本执行完成（无输出）' : '脚本执行失败');
      db.prepare(
        'UPDATE pending_approvals SET status = ?, result_json = ?, resolved_at = ? WHERE id = ?'
      ).run(status, JSON.stringify(pyRes), now, id);
      updateMessageApprovalWidget(
        row.message_id,
        id,
        status,
        resultText,
        pyRes.generatedFiles,
        pyRes.exportWidgets
      );
      return c.json({
        ok: pyRes.ok,
        status,
        resultText,
        generatedFiles: pyRes.generatedFiles,
        exportWidgets: pyRes.exportWidgets,
        durationMs: pyRes.durationMs,
      });
    }

    return c.json({ error: '未知审批类型' }, 400);
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err);
    db.prepare(
      'UPDATE pending_approvals SET status = ?, result_json = ?, resolved_at = ? WHERE id = ?'
    ).run('failed', JSON.stringify({ error: errText }), now, id);
    updateMessageApprovalWidget(row.message_id, id, 'failed', `执行失败：${errText}`);
    return c.json({ ok: false, status: 'failed', resultText: `执行失败：${errText}` }, 400);
  }
});
