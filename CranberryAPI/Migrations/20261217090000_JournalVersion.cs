using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CranberryAPI.Migrations
{
    public partial class JournalVersion : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Adds one column and nothing else. Every existing entry starts at version 0 through the default;
            // no entry is read or rewritten.
            migrationBuilder.AddColumn<int>(
                name: "Version",
                table: "Journals",
                type: "int",
                nullable: false,
                defaultValue: 0);
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "Version", table: "Journals");
        }
    }
}
