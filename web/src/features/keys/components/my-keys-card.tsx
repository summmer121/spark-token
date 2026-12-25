import { useQuery } from "@tanstack/react-query";
import { Info } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Dialog } from "@/components/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { copyToClipboard } from "@/lib/copy-to-clipboard";
import { getServerAddress } from "@/lib/server-address";

import { getApiKeys } from "../api";
import { API_KEY_STATUS } from "../constants";
import { resolveApiKeyModels } from "../lib/api-key-models";
import type { ApiKey } from "../types";
import {
  ApiKeyPlanCell,
  TokenBillingStatusContext,
  useTokenBillingStatuses,
} from "./api-key-plan-cell";
import { useApiKeys } from "./api-keys-provider";
import { CopyConnectionDialog } from "./dialogs/copy-connection-dialog";

/**
 * 普通用户的「我的密钥」列表：密钥由管理员分配，这里只读展示，
 * 提供复制完整密钥与复制 curl 连接信息。
 */
export function MyKeysCard() {
  const { resolveRealKey } = useApiKeys();
  const [dialog, setDialog] = useState<{
    key: string;
    models: string[];
  } | null>(null);
  const [info, setInfo] = useState<ApiKey | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["my-api-keys-card"],
    queryFn: async () => {
      const res = await getApiKeys({ p: 1, size: 100 });
      return res.data?.items ?? [];
    },
  });

  const keys = (data ?? []) as ApiKey[];
  const billingQuery = useTokenBillingStatuses(keys.map((k) => k.id));
  const billingStatuses = billingQuery.data ?? {};

  const copyKey = async (k: ApiKey) => {
    const real = await resolveRealKey(k.id);
    if (!real) {
      toast.error("获取密钥失败");
      return;
    }
    const ok = await copyToClipboard(real);
    if (ok) {
      toast.success("已复制完整密钥");
    } else {
      toast.error("复制失败，请手动复制");
    }
  };

  const openCurl = async (k: ApiKey) => {
    const real = await resolveRealKey(k.id);
    if (!real) {
      toast.error("获取密钥失败");
      return;
    }
    const models = await resolveApiKeyModels(k);
    setDialog({ key: real, models });
  };

  if (isLoading) {
    return (
      <div className="text-muted-foreground rounded-lg border p-6 text-center text-sm">
        加载中…
      </div>
    );
  }

  if (keys.length === 0) {
    return (
      <div className="text-muted-foreground rounded-lg border p-6 text-center text-sm">
        暂无密钥，请联系管理员分配
      </div>
    );
  }

  return (
    <>
      <TokenBillingStatusContext value={billingStatuses}>
        <div className="overflow-hidden rounded-lg border">
          <Table withContainer={false}>
            <TableHeader>
              <TableRow>
                <TableHead className="w-[1%] whitespace-nowrap">
                  密钥 ID
                </TableHead>
                <TableHead>套餐</TableHead>
                <TableHead className="w-[1%] whitespace-nowrap text-right">
                  操作
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {keys.map((k) => (
                <TableRow key={k.id}>
                  <TableCell>
                    <div className="flex items-center gap-2">
                      <span className="font-mono tabular-nums">#{k.id}</span>
                      {k.status === API_KEY_STATUS.ENABLED ? (
                        <Badge variant="secondary">启用</Badge>
                      ) : (
                        <Badge variant="outline">禁用</Badge>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <ApiKeyPlanCell tokenId={k.id} />
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void openCurl(k)}
                      >
                        复制 curl
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setInfo(k)}
                      >
                        <Info className="size-3.5" />
                        信息
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </TokenBillingStatusContext>

      <CopyConnectionDialog
        open={dialog !== null}
        onOpenChange={(open) => {
          if (!open) setDialog(null);
        }}
        tokenKey={dialog?.key ?? ""}
        models={dialog?.models ?? []}
        serverAddress={getServerAddress()}
      />

      <Dialog
        open={info !== null}
        onOpenChange={(open) => {
          if (!open) setInfo(null);
        }}
        title="密钥信息"
        contentClassName="sm:max-w-xl"
        contentHeight="auto"
        footer={
          <>
            <Button variant="outline" onClick={() => setInfo(null)}>
              关闭
            </Button>
            <Button onClick={() => info && void copyKey(info)}>
              复制完整密钥
            </Button>
          </>
        }
      >
        {info && (
          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-[88px_1fr] gap-y-2">
              <span className="text-muted-foreground">密钥 ID</span>
              <span className="font-mono">#{info.id}</span>
              <span className="text-muted-foreground">名称</span>
              <span>{info.name || "—"}</span>
              <span className="text-muted-foreground">分组</span>
              <span>
                {info.group === "auto"
                  ? (info.auto_groups ?? []).join(" / ") || "auto"
                  : info.group || "default"}
              </span>
              <span className="text-muted-foreground">计费方式</span>
              <span>
                {info.billing_mode === "token_pack"
                  ? "一次性 Token 包"
                  : info.billing_mode === "wallet"
                    ? "钱包余额"
                    : "套餐"}
              </span>
            </div>
            <div className="bg-muted/50 max-h-56 overflow-auto rounded-md border p-3 font-mono text-xs break-all select-all">
              {info.key}
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
