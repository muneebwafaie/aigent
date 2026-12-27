import { v, type Infer } from 'convex/values';

export const capabilitiesValidator = v.object({ commerce: v.boolean(), appointments: v.boolean(), forms: v.boolean() });
export type Capabilities = Infer<typeof capabilitiesValidator>;
export const noCapabilities: Capabilities = { commerce: false, appointments: false, forms: false };
