/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as capabilities from "../capabilities.js";
import type * as customers from "../customers.js";
import type * as forms from "../forms.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_capabilities from "../lib/capabilities.js";
import type * as lib_capabilitySetup from "../lib/capabilitySetup.js";
import type * as lib_hostname from "../lib/hostname.js";
import type * as lib_inquiryFormSchema from "../lib/inquiryFormSchema.js";
import type * as lib_inquiryPublication from "../lib/inquiryPublication.js";
import type * as operators from "../operators.js";
import type * as sites from "../sites.js";
import type * as workspaces from "../workspaces.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  capabilities: typeof capabilities;
  customers: typeof customers;
  forms: typeof forms;
  "lib/access": typeof lib_access;
  "lib/capabilities": typeof lib_capabilities;
  "lib/capabilitySetup": typeof lib_capabilitySetup;
  "lib/hostname": typeof lib_hostname;
  "lib/inquiryFormSchema": typeof lib_inquiryFormSchema;
  "lib/inquiryPublication": typeof lib_inquiryPublication;
  operators: typeof operators;
  sites: typeof sites;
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
