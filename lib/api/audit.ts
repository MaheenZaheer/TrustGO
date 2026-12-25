export async function recordAdminAuditLog(
  supabase: {
    schema: (name: string) => {
      from: (table: string) => {
        insert: (row: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
      };
    };
  },
  adminId: string,
  action: string,
  targetType: string,
  targetId: string,
  details: Record<string, unknown> = {}
) {
  try {
    const { error } = await supabase
      .schema("public")
      .from("admin_audit_logs")
      .insert({
        admin_id: adminId,
        action,
        target_type: targetType,
        target_id: targetId,
        details,
      });
    if (error) {
      console.error("[admin-audit] insert failed:", error);
    }
  } catch (err) {
    console.error("[admin-audit] unexpected error:", err);
  }
}
