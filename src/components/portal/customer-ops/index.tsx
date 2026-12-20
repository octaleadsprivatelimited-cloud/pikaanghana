import { CustomersWorkspace } from "./CustomersWorkspace";
import { ReturnsWorkspace } from "./ReturnsWorkspace";
import { SupportWorkspace } from "./SupportWorkspace";

export type CustomerOperationsTab =
  "Customers" | "Returns" | "Support";

export function AdminCustomerOperations({
  module,
  canRefund = false,
  canManageCustomers = false,
  canUpdateReturns = false,
  canDispatchReplacement = false,
  canExportReturns = false,
  canEditReturnReasons = false,
  canReadReturnStock = false,
  canUpdateReturnStock = false,
  canReadRefundDocuments = false,
  returnSearch = "",
}: {
  module: CustomerOperationsTab;
  canRefund?: boolean;
  canManageCustomers?: boolean;
  canUpdateReturns?: boolean;
  canDispatchReplacement?: boolean;
  canExportReturns?: boolean;
  canEditReturnReasons?: boolean;
  canReadReturnStock?: boolean;
  canUpdateReturnStock?: boolean;
  canReadRefundDocuments?: boolean;
  returnSearch?: string;
}) {
  if (module === "Customers") return <CustomersWorkspace canManage={canManageCustomers} />;
  if (module === "Returns") return <ReturnsWorkspace key={returnSearch} initialSearch={returnSearch} canRefund={canRefund} canUpdate={canUpdateReturns} canDispatchReplacement={canDispatchReplacement} canExport={canExportReturns} canEditReasons={canEditReturnReasons} canReadStock={canReadReturnStock} canUpdateStock={canUpdateReturnStock} canReadRefundDocuments={canReadRefundDocuments} />;
  return <SupportWorkspace />;
}
