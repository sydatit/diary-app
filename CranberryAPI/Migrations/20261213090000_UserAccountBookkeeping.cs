using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CranberryAPI.Migrations
{
    public partial class UserAccountBookkeeping : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // All nullable or defaulted, so existing accounts need no backfill.
            migrationBuilder.AddColumn<DateTime>(name: "CreatedAt", table: "AspNetUsers", type: "datetime(6)", nullable: true);
            migrationBuilder.AddColumn<DateTime>(name: "LastActiveAt", table: "AspNetUsers", type: "datetime(6)", nullable: true);
            migrationBuilder.AddColumn<DateTime>(name: "DisabledAt", table: "AspNetUsers", type: "datetime(6)", nullable: true);
            migrationBuilder.AddColumn<bool>(name: "MustChangePassword", table: "AspNetUsers", type: "tinyint(1)", nullable: false, defaultValue: false);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "CreatedAt", table: "AspNetUsers");
            migrationBuilder.DropColumn(name: "LastActiveAt", table: "AspNetUsers");
            migrationBuilder.DropColumn(name: "DisabledAt", table: "AspNetUsers");
            migrationBuilder.DropColumn(name: "MustChangePassword", table: "AspNetUsers");
        }
    }
}
