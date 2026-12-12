using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

#pragma warning disable CA1814 // Prefer jagged arrays over multidimensional

namespace Acoustics.Infrastructure.Persistence.Migrations
{
    /// <inheritdoc />
    public partial class AddResidentialMaterials : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.InsertData(
                table: "materials",
                columns: new[] { "id", "absorption", "category", "created_at", "name", "owner_id", "scattering" },
                values: new object[,]
                {
                    { new Guid("0b1e0000-0000-4000-8000-00000000000c"), new[] { 0.012999999999999999, 0.014999999999999999, 0.02, 0.029999999999999999, 0.040000000000000001, 0.050000000000000003 }, "Wall", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Plaster on masonry (smooth)", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-00000000000d"), new[] { 0.01, 0.01, 0.02, 0.02, 0.02, 0.029999999999999999 }, "Wall", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Brick (painted)", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-00000000000e"), new[] { 0.01, 0.01, 0.014999999999999999, 0.02, 0.02, 0.02 }, "Floor", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Concrete or terrazzo floor", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-00000000000f"), new[] { 0.02, 0.029999999999999999, 0.029999999999999999, 0.029999999999999999, 0.029999999999999999, 0.02 }, "Floor", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Vinyl, linoleum or cork on concrete", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000010"), new[] { 0.14999999999999999, 0.11, 0.10000000000000001, 0.070000000000000007, 0.059999999999999998, 0.070000000000000007 }, "Floor", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Wood floor (on joists)", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000011"), new[] { 0.080000000000000002, 0.23999999999999999, 0.56999999999999995, 0.68999999999999995, 0.70999999999999996, 0.72999999999999998 }, "Floor", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Carpet on underlay", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000012"), new[] { 0.17999999999999999, 0.059999999999999998, 0.040000000000000001, 0.029999999999999999, 0.02, 0.02 }, "Glazing", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Glass (large heavy pane)", null, 0.050000000000000003 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000013"), new[] { 0.029999999999999999, 0.040000000000000001, 0.11, 0.17000000000000001, 0.23999999999999999, 0.34999999999999998 }, "Absorber", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Light curtain (flat against wall)", null, 0.10000000000000001 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000014"), new[] { 0.070000000000000007, 0.31, 0.48999999999999999, 0.75, 0.69999999999999996, 0.59999999999999998 }, "Absorber", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Medium curtain (draped)", null, 0.29999999999999999 },
                    { new Guid("0b1e0000-0000-4000-8000-000000000015"), new[] { 0.01, 0.01, 0.01, 0.01, 0.02, 0.02 }, "Wall", new DateTimeOffset(new DateTime(2026, 12, 1, 0, 0, 0, 0, DateTimeKind.Unspecified), new TimeSpan(0, 0, 0, 0, 0)), "Glazed tile or marble", null, 0.050000000000000003 }
                });
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-00000000000c"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-00000000000d"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-00000000000e"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-00000000000f"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-000000000010"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-000000000011"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-000000000012"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-000000000013"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-000000000014"));

            migrationBuilder.DeleteData(
                table: "materials",
                keyColumn: "id",
                keyValue: new Guid("0b1e0000-0000-4000-8000-000000000015"));
        }
    }
}
