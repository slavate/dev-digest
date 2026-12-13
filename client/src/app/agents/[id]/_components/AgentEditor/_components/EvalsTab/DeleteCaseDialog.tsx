"use client";

import { useTranslations } from "next-intl";
import { Button, Modal } from "@devdigest/ui";
import { useDeleteEvalCase } from "@/lib/hooks/eval";
import { s } from "./styles";

/** AC-60: delete asks first. Mount it only while a case is pending deletion. */
export function DeleteCaseDialog({
  agentId,
  target,
  onClose,
}: {
  agentId: string;
  target: { id: string; name: string };
  onClose: () => void;
}) {
  const t = useTranslations("eval.evalsTab.deleteConfirm");
  const del = useDeleteEvalCase(agentId);
  return (
    <Modal
      width={440}
      title={t("title")}
      onClose={onClose}
      footer={
        <div style={s.dialogFooter}>
          <Button onClick={onClose}>{t("cancel")}</Button>
          <Button
            kind="danger"
            icon="Trash"
            loading={del.isPending}
            onClick={() => del.mutate(target.id, { onSuccess: onClose })}
          >
            {t("confirm")}
          </Button>
        </div>
      }
    >
      <p style={{ ...s.dialogBody, margin: 0, padding: "18px 24px" }}>{t("body", { name: target.name })}</p>
    </Modal>
  );
}
