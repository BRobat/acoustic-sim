using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

#pragma warning disable CA1814 // Prefer jagged arrays over multidimensional

namespace Acoustics.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddMaterialsAndRooms : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "materials",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: true),
                    name = table.Column<string>(type: "text", nullable: false),
                    category = table.Column<string>(type: "text", nullable: false),
                    absorption = table.Column<double[]>(type: "double precision[]", nullable: false),
                    scattering = table.Column<double>(type: "double precision", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_materials", x => x.id);
                    table.ForeignKey(
                        name: "fk_materials_users_owner_id",
                        column: x => x.owner_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "rooms",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    owner_id = table.Column<Guid>(type: "uuid", nullable: false),
                    name = table.Column<string>(type: "text", nullable: false),
                    latest_version_no = table.Column<int>(type: "integer", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false),
                    updated_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_rooms", x => x.id);
                    table.ForeignKey(
                        name: "fk_rooms_users_owner_id",
                        column: x => x.owner_id,
                        principalTable: "users",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateTable(
                name: "room_versions",
                columns: table => new
                {
                    id = table.Column<Guid>(type: "uuid", nullable: false),
                    room_id = table.Column<Guid>(type: "uuid", nullable: false),
                    version_no = table.Column<int>(type: "integer", nullable: false),
                    geometry = table.Column<string>(type: "jsonb", nullable: false),
                    materials_snapshot = table.Column<string>(type: "jsonb", nullable: false),
                    created_at = table.Column<DateTimeOffset>(type: "timestamp with time zone", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("pk_room_versions", x => x.id);
                    table.ForeignKey(
                        name: "fk_room_versions_rooms_room_id",
                        column: x => x.room_id,
                        principalTable: "rooms",
                        principalColumn: "id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.InsertData(
                table: "materials",
                columns: new[] { "id", "absorption", "category", "created_at", "name", "owner_id", "scattering" },
                values: new object[,]
                {
                    { new Guid("0b1e0000-0000-4000-8000-000000000001"), new[] { 0.10000000000000001, 0.050000000000000003, 0.059999999999999998, 0.070000000000000007, 0.089999999999999997, 0.080000000000000002 }, "Wall", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Concrete (painted)", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000002"), new[] { 0.029999999999999999, 0.029999999999999999, 0.029999999999999999, 0.040000000000000001, 0.050000000000000003, 0.070000000000000007 }, "Wall", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Brick", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000003"), new[] { 0.28999999999999998, 0.10000000000000001, 0.050000000000000003, 0.040000000000000001, 0.070000000000000007, 0.089999999999999997 }, "Wall", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Plasterboard on studs", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000004"), new[] { 0.34999999999999998, 0.25, 0.17999999999999999, 0.12, 0.070000000000000007, 0.040000000000000001 }, "Glazing", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Glass (window)", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000005"), new[] { 0.28000000000000003, 0.22, 0.17000000000000001, 0.089999999999999997, 0.10000000000000001, 0.11 }, "Wall", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Wood panel", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000006"), new[] { 0.02, 0.059999999999999998, 0.14000000000000001, 0.37, 0.59999999999999998, 0.65000000000000002 }, "Floor", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Carpet on concrete", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000007"), new[] { 0.14000000000000001, 0.34999999999999998, 0.55000000000000004, 0.71999999999999997, 0.69999999999999996, 0.65000000000000002 }, "Absorber", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Heavy curtain", null, 0.29999999999999999 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000008"), new[] { 0.69999999999999996, 0.66000000000000003, 0.71999999999999997, 0.92000000000000004, 0.88, 0.75 }, "Ceiling", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Acoustic ceiling tile", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000009"), new[] { 0.17000000000000001, 0.85999999999999999, 0.98999999999999999, 0.98999999999999999, 0.98999999999999999, 0.97999999999999998 }, "Absorber", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Mineral wool panel 50 mm", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-00000000000a"), new[] { 0.39000000000000001, 0.56999999999999995, 0.80000000000000004, 0.93999999999999995, 0.92000000000000004, 0.87 }, "Furnishing", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Audience / upholstered seats", null, 0.69999999999999996 },
                    { new Guid("0b1e0000-0000-4000-8000-00000000000b"), new[] { 0.040000000000000001, 0.040000000000000001, 0.070000000000000007, 0.059999999999999998, 0.059999999999999998, 0.070000000000000007 }, "Floor", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Parquet", null, 0.050000000000000003 }
                });

            migrationBuilder.CreateIndex(
                name: "ix_materials_owner_id",
                table: "materials",
                column: "owner_id");

            migrationBuilder.CreateIndex(
                name: "ix_room_versions_room_id_version_no",
                table: "room_versions",
                columns: new[] { "room_id", "version_no" },
                unique: true);

            migrationBuilder.CreateIndex(
                name: "ix_rooms_owner_id_updated_at",
                table: "rooms",
                columns: new[] { "owner_id", "updated_at" });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "materials");

            migrationBuilder.DropTable(
                name: "room_versions");

            migrationBuilder.DropTable(
                name: "rooms");
        }
    }
}
