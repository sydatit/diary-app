using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CranberryAPI.Migrations
{
    public partial class PasswordReset : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Four new columns and nothing else. All nullable or defaulted, so existing accounts need no backfill.
            migrationBuilder.AddColumn<string>(name: "PasswordResetCodeHash", table: "AspNetUsers", type: "longtext", nullable: true)
                .Annotation("MySql:CharSet", "utf8mb4");
            migrationBuilder.AddColumn<DateTime>(name: "PasswordResetExpiresAt", table: "AspNetUsers", type: "datetime(6)", nullable: true);
            migrationBuilder.AddColumn<DateTime>(name: "PasswordResetSentAt", table: "AspNetUsers", type: "datetime(6)", nullable: true);
            migrationBuilder.AddColumn<int>(name: "PasswordResetAttempts", table: "AspNetUsers", type: "int", nullable: false, defaultValue: 0);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "PasswordResetCodeHash", table: "AspNetUsers");
            migrationBuilder.DropColumn(name: "PasswordResetExpiresAt", table: "AspNetUsers");
            migrationBuilder.DropColumn(name: "PasswordResetSentAt", table: "AspNetUsers");
            migrationBuilder.DropColumn(name: "PasswordResetAttempts", table: "AspNetUsers");
        }
    }
}
