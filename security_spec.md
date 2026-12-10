# Security Specification — EduRadar RBAC (Admin & Operators)

## 1. Data Invariants
1. **Default-Deny Catch-All**: No unauthenticated or unlisted Firestore path may be read or written.
2. **Email Verification Mandate**: Every authenticated rule requires `request.auth.token.email_verified == true`.
3. **Zero Privilege Escalation**: Non-admin users can NEVER write to `/admins`, can NEVER create or delete `/operators`, and can NEVER change `active`, `allowedModules`, `roleCategory`, `assignedClassIds`, or `createdBy` on their own `/operators/{operatorId}` document.
4. **PII Isolation on `/operators`**: Operators can only `get` or `list` their OWN operator record matching `resource.data.email == request.auth.token.email`. Blanket reads/lists are forbidden.
5. **Immutable Audit Trail**: `/operatorAuditLogs` is append-only; updates and deletes are strictly denied for everyone.
6. **Temporal Integrity**: `createdAt` and `updatedAt` are validated against `request.time`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read of `/operators`**: Any `get`/`list` with `request.auth == null`.
2. **Unverified email admin spoof**: `request.auth.token.email == 'prof.maicom@gmail.com'` with `email_verified == false`.
3. **Operator self-promotion to `/admins/{uid}`**: Non-admin authenticated user writing to `/admins`.
4. **Operator creating another operator**: Non-admin writing a new document in `/operators`.
5. **Operator reading another operator's PII**: Operator A querying `/operators` without matching `resource.data.email == request.auth.token.email`.
6. **Operator escalating `allowedModules`**: Operator updating `allowedModules` or `active` on their own `/operators/{id}` document.
7. **Shadow Field Injection on `/operators`**: Admin payload containing extra unknown key `isSuperRoot: true` (blocked by `hasOnly`).
8. **Oversized Document ID Poisoning**: Document ID > 128 chars or containing invalid characters (`../bad`).
9. **Oversized String Exhaustion**: `name` > 120 chars or `summary` > 300 chars.
10. **Client-Forged Timestamp**: Payload with `createdAt` not equal to `request.time`.
11. **Mutating Immutable `createdBy`**: Admin updating `createdBy` or `createdAt` on an existing `/operators/{id}` doc.
12. **Tampering with Audit Logs**: Any `update` or `delete` attempt on `/operatorAuditLogs/{logId}`.
