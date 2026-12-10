import { randomUUID } from "node:crypto";
import * as Db from "@cap/database/schema";
import {
	CurrentUser,
	type Folder,
	type Organisation,
	type Space,
	type User,
} from "@cap/web-domain";
import { and, eq } from "drizzle-orm";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import { Effect, Exit, Option } from "effect";
import { createPool, type Pool } from "mysql2/promise";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { canViewFolder } from "@/actions/folders/folder-access";
import { Folders } from "../../../../packages/web-backend/src/Folders";

const fixture = vi.hoisted(() => ({ database: undefined as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("@cap/database", async (importOriginal) => ({
	...(await importOriginal<typeof import("@cap/database")>()),
	db: () => {
		if (!fixture.database) throw new Error("Test database is not connected.");
		return fixture.database;
	},
}));

const databaseUrl = process.env.CAP_INFRA_TEST_DATABASE_URL;
const id = () => randomUUID().replaceAll("-", "").slice(0, 15);
const database = () => fixture.database as MySql2Database;

const createOrganization = async () => {
	const orgId = id() as Organisation.OrganisationId;
	await database()
		.insert(Db.organizations)
		.values({ id: orgId, name: "Acme", ownerId: id() as User.UserId });
	return orgId;
};

const addMember = async (
	organizationId: Organisation.OrganisationId,
	userId: User.UserId,
) => {
	await database().insert(Db.organizationMembers).values({
		id: id(),
		organizationId,
		userId,
		role: "member",
	});
};

const createSpace = async (
	organizationId: Organisation.OrganisationId,
	members: Array<{ userId: User.UserId; role: "admin" | "member" }>,
) => {
	const spaceId = id() as Space.SpaceIdOrOrganisationId;
	await database()
		.insert(Db.spaces)
		.values({
			id: spaceId,
			name: "Launch",
			organizationId,
			createdById: id() as User.UserId,
		});
	await database()
		.insert(Db.spaceMembers)
		.values(members.map((member) => ({ id: id(), spaceId, ...member })));
	return spaceId;
};

const createFolder = (
	user: {
		id: User.UserId;
		activeOrganizationId: Organisation.OrganisationId;
	},
	spaceId: Space.SpaceIdOrOrganisationId,
	parentId: Folder.FolderId | null = null,
) =>
	Effect.flatMap(Folders, (folders) =>
		folders.create({
			name: "Briefs",
			color: "normal",
			spaceId: Option.some(spaceId),
			parentId: Option.fromNullable(parentId),
		}),
	).pipe(
		Effect.provide(Folders.Default),
		Effect.provideService(CurrentUser, {
			...user,
			email: `${user.id}@example.com`,
			iconUrlOrKey: Option.none(),
		}),
		Effect.runPromiseExit,
	);

const foldersIn = (spaceId: Space.SpaceIdOrOrganisationId) =>
	database().select().from(Db.folders).where(eq(Db.folders.spaceId, spaceId));

describe.runIf(Boolean(databaseUrl))(
	"creating a folder in a space of another organization",
	() => {
		let pool: Pool;

		beforeAll(async () => {
			if (!databaseUrl) throw new Error("Missing isolated test database URL.");
			const url = new URL(databaseUrl);
			if (
				url.protocol !== "mysql:" ||
				!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
				!/^\/cap_infra_[a-z0-9_]+$/.test(url.pathname)
			)
				throw new Error("These tests require a session-scoped local database.");
			pool = createPool({ uri: databaseUrl, connectionLimit: 4 });
			fixture.database = drizzle(pool);
		});

		afterAll(async () => {
			await pool?.end();
		});

		const setup = async () => {
			const activeOrg = await createOrganization();
			const spaceOrg = await createOrganization();
			const admin = id() as User.UserId;
			const teammate = id() as User.UserId;
			await addMember(activeOrg, admin);
			await addMember(spaceOrg, admin);
			await addMember(spaceOrg, teammate);
			const spaceId = await createSpace(spaceOrg, [
				{ userId: admin, role: "admin" },
				{ userId: teammate, role: "member" },
			]);
			return {
				spaceOrg,
				spaceId,
				teammate,
				admin: { id: admin, activeOrganizationId: activeOrg },
			};
		};

		it("files the folder under the space's organization so its members can open it", async () => {
			const { admin, spaceId, spaceOrg, teammate } = await setup();

			expect(Exit.isSuccess(await createFolder(admin, spaceId))).toBe(true);

			const [folder] = await foldersIn(spaceId);
			if (!folder) throw new Error("Missing folder");
			expect(await canViewFolder(teammate, folder)).toBe(true);
			expect(folder.organizationId).toBe(spaceOrg);
		});

		it("creates a subfolder in that space", async () => {
			const { admin, spaceId, spaceOrg } = await setup();
			expect(
				Exit.isSuccess(
					await createFolder(
						{ id: admin.id, activeOrganizationId: spaceOrg },
						spaceId,
					),
				),
			).toBe(true);
			const [parent] = await foldersIn(spaceId);
			if (!parent) throw new Error("Missing parent folder");

			expect(
				Exit.isSuccess(await createFolder(admin, spaceId, parent.id)),
			).toBe(true);
			const children = await database()
				.select({ id: Db.folders.id })
				.from(Db.folders)
				.where(
					and(
						eq(Db.folders.spaceId, spaceId),
						eq(Db.folders.parentId, parent.id),
					),
				);
			expect(children).toHaveLength(1);
		});
	},
);
