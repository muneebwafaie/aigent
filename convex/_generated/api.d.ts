/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as analytics from "../analytics.js";
import type * as appointmentAttendance from "../appointmentAttendance.js";
import type * as appointmentAvailability from "../appointmentAvailability.js";
import type * as appointmentChanges from "../appointmentChanges.js";
import type * as appointmentConflicts from "../appointmentConflicts.js";
import type * as appointmentLinks from "../appointmentLinks.js";
import type * as appointmentManual from "../appointmentManual.js";
import type * as appointmentPayments from "../appointmentPayments.js";
import type * as appointmentStaff from "../appointmentStaff.js";
import type * as appointments from "../appointments.js";
import type * as assortmentImports from "../assortmentImports.js";
import type * as businessActivity from "../businessActivity.js";
import type * as capabilities from "../capabilities.js";
import type * as customerHistory from "../customerHistory.js";
import type * as customerImports from "../customerImports.js";
import type * as customers from "../customers.js";
import type * as delivery from "../delivery.js";
import type * as forms from "../forms.js";
import type * as http from "../http.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_activityStream from "../lib/activityStream.js";
import type * as lib_appointmentAdmission from "../lib/appointmentAdmission.js";
import type * as lib_appointmentBlocks from "../lib/appointmentBlocks.js";
import type * as lib_appointmentClock from "../lib/appointmentClock.js";
import type * as lib_appointmentConflictSchema from "../lib/appointmentConflictSchema.js";
import type * as lib_appointmentPolicy from "../lib/appointmentPolicy.js";
import type * as lib_appointmentResources from "../lib/appointmentResources.js";
import type * as lib_appointmentRules from "../lib/appointmentRules.js";
import type * as lib_appointmentStaff from "../lib/appointmentStaff.js";
import type * as lib_assortmentCsv from "../lib/assortmentCsv.js";
import type * as lib_assortmentImportSchema from "../lib/assortmentImportSchema.js";
import type * as lib_capabilities from "../lib/capabilities.js";
import type * as lib_capabilitySetup from "../lib/capabilitySetup.js";
import type * as lib_catalogAccess from "../lib/catalogAccess.js";
import type * as lib_customerCsv from "../lib/customerCsv.js";
import type * as lib_customerHistorySchema from "../lib/customerHistorySchema.js";
import type * as lib_hostname from "../lib/hostname.js";
import type * as lib_inquiryFormSchema from "../lib/inquiryFormSchema.js";
import type * as lib_inquiryPublication from "../lib/inquiryPublication.js";
import type * as lib_mediaAccess from "../lib/mediaAccess.js";
import type * as lib_onlineStock from "../lib/onlineStock.js";
import type * as lib_onlineStockSchema from "../lib/onlineStockSchema.js";
import type * as lib_orderDelivery from "../lib/orderDelivery.js";
import type * as lib_orderLifecycle from "../lib/orderLifecycle.js";
import type * as lib_orderRefundSchema from "../lib/orderRefundSchema.js";
import type * as lib_orderReturnSchema from "../lib/orderReturnSchema.js";
import type * as lib_orderReturns from "../lib/orderReturns.js";
import type * as lib_orderSchema from "../lib/orderSchema.js";
import type * as lib_productContent from "../lib/productContent.js";
import type * as lib_siteContent from "../lib/siteContent.js";
import type * as lib_siteTemplates from "../lib/siteTemplates.js";
import type * as media from "../media.js";
import type * as operators from "../operators.js";
import type * as orderAdjustments from "../orderAdjustments.js";
import type * as orderLinks from "../orderLinks.js";
import type * as orders from "../orders.js";
import type * as previewReview from "../previewReview.js";
import type * as products from "../products.js";
import type * as recordedFinances from "../recordedFinances.js";
import type * as sites from "../sites.js";
import type * as stock from "../stock.js";
import type * as workspaces from "../workspaces.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  analytics: typeof analytics;
  appointmentAttendance: typeof appointmentAttendance;
  appointmentAvailability: typeof appointmentAvailability;
  appointmentChanges: typeof appointmentChanges;
  appointmentConflicts: typeof appointmentConflicts;
  appointmentLinks: typeof appointmentLinks;
  appointmentManual: typeof appointmentManual;
  appointmentPayments: typeof appointmentPayments;
  appointmentStaff: typeof appointmentStaff;
  appointments: typeof appointments;
  assortmentImports: typeof assortmentImports;
  businessActivity: typeof businessActivity;
  capabilities: typeof capabilities;
  customerHistory: typeof customerHistory;
  customerImports: typeof customerImports;
  customers: typeof customers;
  delivery: typeof delivery;
  forms: typeof forms;
  http: typeof http;
  "lib/access": typeof lib_access;
  "lib/activityStream": typeof lib_activityStream;
  "lib/appointmentAdmission": typeof lib_appointmentAdmission;
  "lib/appointmentBlocks": typeof lib_appointmentBlocks;
  "lib/appointmentClock": typeof lib_appointmentClock;
  "lib/appointmentConflictSchema": typeof lib_appointmentConflictSchema;
  "lib/appointmentPolicy": typeof lib_appointmentPolicy;
  "lib/appointmentResources": typeof lib_appointmentResources;
  "lib/appointmentRules": typeof lib_appointmentRules;
  "lib/appointmentStaff": typeof lib_appointmentStaff;
  "lib/assortmentCsv": typeof lib_assortmentCsv;
  "lib/assortmentImportSchema": typeof lib_assortmentImportSchema;
  "lib/capabilities": typeof lib_capabilities;
  "lib/capabilitySetup": typeof lib_capabilitySetup;
  "lib/catalogAccess": typeof lib_catalogAccess;
  "lib/customerCsv": typeof lib_customerCsv;
  "lib/customerHistorySchema": typeof lib_customerHistorySchema;
  "lib/hostname": typeof lib_hostname;
  "lib/inquiryFormSchema": typeof lib_inquiryFormSchema;
  "lib/inquiryPublication": typeof lib_inquiryPublication;
  "lib/mediaAccess": typeof lib_mediaAccess;
  "lib/onlineStock": typeof lib_onlineStock;
  "lib/onlineStockSchema": typeof lib_onlineStockSchema;
  "lib/orderDelivery": typeof lib_orderDelivery;
  "lib/orderLifecycle": typeof lib_orderLifecycle;
  "lib/orderRefundSchema": typeof lib_orderRefundSchema;
  "lib/orderReturnSchema": typeof lib_orderReturnSchema;
  "lib/orderReturns": typeof lib_orderReturns;
  "lib/orderSchema": typeof lib_orderSchema;
  "lib/productContent": typeof lib_productContent;
  "lib/siteContent": typeof lib_siteContent;
  "lib/siteTemplates": typeof lib_siteTemplates;
  media: typeof media;
  operators: typeof operators;
  orderAdjustments: typeof orderAdjustments;
  orderLinks: typeof orderLinks;
  orders: typeof orders;
  previewReview: typeof previewReview;
  products: typeof products;
  recordedFinances: typeof recordedFinances;
  sites: typeof sites;
  stock: typeof stock;
  workspaces: typeof workspaces;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
