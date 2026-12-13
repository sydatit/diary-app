using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace CranberryAPI.Migrations
{
    public partial class JournalTextFormat : Migration
    {
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            // Adds one column and nothing else. Every existing entry becomes "plain" through the default,
            // which is what it is; no entry text is read or rewritten.
            migrationBuilder.AddColumn<string>(
                name: "TextFormat",
                table: "Journals",
                type: "varchar(10)",
                maxLength: 10,
                nullable: false,
                defaultValue: "plain");
        }

        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(name: "TextFormat", table: "Journals");
        }
    }
}
