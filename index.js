// ============================================================
//  Scrim VC Role Bot — Discord.js v14
//  - Auto moves users from grab VC to team VC
//  - Assigns viewer role on entry
//  - Removes role on leave + 5 min cooldown
//  - If user stays in grab VC during cooldown, auto-moves after 5 min
//  - !dnd <team>    — Toggles DND mode (staff only)
//  - !remove <team> — Removes team from bot completely (staff only)
//  - !add <team>    — Adds team back to bot (staff only)
//  - !cd            — Check remaining cooldown (anywhere)
// ============================================================

const { Client, GatewayIntentBits, EmbedBuilder } = require("discord.js");

// ─── CONFIGURATION ───────────────────────────────────────────
const GUILD_ID      = "1496765577568456784";
const STAFF_CHANNEL = "1496819745817890930";

const GRAB_TO_TEAM_VC = {
  "1501253892363518022": "1496767322310971413", // grab CAESURA  → CAESURA VC
  "1501253936659828806": "1496767490825388112", // grab PULSE    → PULSE VC
  "1501254298732855337": "1498630903709040771", // grab ACADEMY  → ACADEMY VC
};

const VC_ROLE_MAP = {
  "1496767490825388112": "1496862140953526282", // PULSE VC    → PULSE role
  "1496767322310971413": "1496862063501512745", // CAESURA VC  → CAESURA role
  "1498630903709040771": "1499197035902140447", // ACADEMY VC  → ACADEMY role
};

const TEAM_NAME_TO_VC = {
  "caesura": "1496767322310971413",
  "pulse":   "1496767490825388112",
  "academy": "1498630903709040771",
};

const GRAB_TO_TEAM_NAME = {
  "1501253892363518022": "CAESURA",
  "1501253936659828806": "PULSE",
  "1501254298732855337": "ACADEMY",
};

const COOLDOWN_MS = 5 * 60 * 1000;
const cooldowns    = new Map();
const dndTeams     = new Set();
const removedTeams = new Set(); // teams completely removed from bot
// ─────────────────────────────────────────────────────────────

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildVoiceStates,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

// ─── EMBEDS ──────────────────────────────────────────────────
function cooldownEmbed(member, minutes, seconds) {
  return new EmbedBuilder()
    .setColor(0xFF4C4C)
    .setTitle("You are on cooldown!")
    .setDescription(`${member}, you recently left a team VC and cannot be auto-moved yet.`)
    .addFields(
      { name: "Time Remaining", value: `**${minutes} minute(s) and ${seconds} second(s)**`, inline: false },
      { name: "Need help?", value: "Mention **@Karu** or **@NXT xiayz** if you need assistance.", inline: false },
      { name: "Tip", value: "Stay in the grab channel and the bot will auto-move you once the cooldown expires!\nUse `!cd` anytime to check your remaining cooldown.", inline: false }
    )
    .setFooter({ text: "Scrim Grab Bot" })
    .setTimestamp();
}

function noCooldownEmbed(member) {
  return new EmbedBuilder()
    .setColor(0x57F287)
    .setTitle("No Active Cooldown")
    .setDescription(`${member}, you have no active cooldown. You are free to join a grab channel!`)
    .setFooter({ text: "Scrim Grab Bot" })
    .setTimestamp();
}

function dndEmbed(member, teamName) {
  return new EmbedBuilder()
    .setColor(0xFFA500)
    .setTitle("Team is on DND")
    .setDescription(`${member}, the **${teamName}** team is currently on DND mode.\nOnly staff can move you into this channel.`)
    .addFields(
      { name: "Need help?", value: "Mention **@Karu** or **@NXT xiayz** if you need assistance.", inline: false }
    )
    .setFooter({ text: "Scrim Grab Bot" })
    .setTimestamp();
}

// ─── READY ───────────────────────────────────────────────────
client.once("clientReady", () => {
  console.log(`Logged in as ${client.user.tag}`);
  console.log(`Monitoring: PULSE | CAESURA | ACADEMY`);
});

// ─── HELPER: Try to move member ──────────────────────────────
async function tryMoveToTeamVC(member, grabVCId, teamVCId) {
  const teamName = GRAB_TO_TEAM_NAME[grabVCId];

  if (removedTeams.has(teamVCId)) {
    console.log(`[REMOVED] ${member.user.tag} tried to join ${teamName} but bot access is removed.`);
    return false;
  }

  if (dndTeams.has(teamVCId)) {
    try {
      const grabChannel = await client.channels.fetch(grabVCId);
      if (grabChannel && grabChannel.isVoiceBased()) {
        await grabChannel.send({
          content: `${member}`,
          embeds: [dndEmbed(member, teamName)]
        });
      }
    } catch (err) {
      console.error(`Failed to send DND message:`, err.message);
    }
    console.log(`[DND BLOCKED] ${member.user.tag} — ${teamName} is on DND.`);
    return false;
  }

  try {
    await member.voice.setChannel(teamVCId, "Auto-moved from grab channel");
    console.log(`[MOVED] ${member.user.tag} → ${teamName} VC.`);
    return true;
  } catch (err) {
    console.error(`Failed to move ${member.user.tag}:`, err.message);
    return false;
  }
}

// ─── COMMANDS ────────────────────────────────────────────────
client.on("messageCreate", async (message) => {
  if (message.author.bot) return;
  const args    = message.content.trim().toLowerCase().split(/\s+/);
  const command = args[0];

  // ── !cd (anywhere) ──────────────────────────────────────
  if (command === "!cd") {
    const userId   = message.author.id;
    const timeLeft = cooldowns.has(userId) ? COOLDOWN_MS - (Date.now() - cooldowns.get(userId)) : 0;

    if (!cooldowns.has(userId) || timeLeft <= 0) {
      cooldowns.delete(userId);
      return message.reply({ embeds: [noCooldownEmbed(message.member)] });
    }

    const minutes = Math.floor(timeLeft / 1000 / 60);
    const seconds = Math.floor((timeLeft / 1000) % 60);
    return message.reply({ embeds: [cooldownEmbed(message.member, minutes, seconds)] });
  }

  // ── Staff only commands ──────────────────────────────────
  if (message.channel.id !== STAFF_CHANNEL) return;

  const teamArg  = args[1];
  const teamVCId = teamArg ? TEAM_NAME_TO_VC[teamArg] : null;
  const teamName = teamArg ? teamArg.toUpperCase() : null;

  const invalidUsageEmbed = (usage) => new EmbedBuilder()
    .setColor(0xFF4C4C)
    .setTitle("Invalid Usage")
    .setDescription(`Usage: \`${usage}\`\nAvailable teams: \`caesura\`, \`pulse\`, \`academy\``)
    .setFooter({ text: "Scrim Grab Bot" });

  // ── !dnd ────────────────────────────────────────────────
  if (command === "!dnd") {
    if (!teamArg || !teamVCId) return message.reply({ embeds: [invalidUsageEmbed("!dnd <team>")] });

    if (dndTeams.has(teamVCId)) {
      dndTeams.delete(teamVCId);
      console.log(`[DND OFF] ${teamName} by ${message.author.tag}.`);

      await message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0x57F287)
            .setTitle(`${teamName} — DND Disabled`)
            .setDescription(`**${teamName}** is now **open**. Auto-moving anyone waiting in the grab channel...`)
            .setFooter({ text: "Scrim Grab Bot" })
            .setTimestamp()
        ]
      });

      // Auto-move anyone waiting in grab VC
      const grabVCId = Object.keys(GRAB_TO_TEAM_VC).find(k => GRAB_TO_TEAM_VC[k] === teamVCId);
      if (grabVCId) {
        try {
          const guild       = await client.guilds.fetch(GUILD_ID);
          const grabChannel = await guild.channels.fetch(grabVCId);
          if (grabChannel && grabChannel.members.size > 0) {
            for (const [, waitingMember] of grabChannel.members) {
              if (waitingMember.user.bot) continue;
              await tryMoveToTeamVC(waitingMember, grabVCId, teamVCId);
            }
          }
        } catch (err) {
          console.error(`Failed to auto-move after DND off:`, err.message);
        }
      }
    } else {
      dndTeams.add(teamVCId);
      console.log(`[DND ON] ${teamName} by ${message.author.tag}.`);
      await message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xFFA500)
            .setTitle(`${teamName} — DND Enabled`)
            .setDescription(`**${teamName}** is now on **DND**. Users will not be auto-moved. Staff can still drag manually.`)
            .setFooter({ text: "Scrim Grab Bot" })
            .setTimestamp()
        ]
      });
    }
  }

  // ── !remove ─────────────────────────────────────────────
  if (command === "!remove") {
    if (!teamArg || !teamVCId) return message.reply({ embeds: [invalidUsageEmbed("!remove <team>")] });

    if (removedTeams.has(teamVCId)) {
      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xFF4C4C)
            .setTitle(`${teamName} — Already Removed`)
            .setDescription(`**${teamName}** is already removed from the bot. Use \`!add ${teamArg}\` to restore access.`)
            .setFooter({ text: "Scrim Grab Bot" })
            .setTimestamp()
        ]
      });
    }

    removedTeams.add(teamVCId);
    dndTeams.delete(teamVCId); // also clear DND if set
    console.log(`[REMOVED] ${teamName} removed from bot by ${message.author.tag}.`);
    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x808080)
          .setTitle(`${teamName} — Removed`)
          .setDescription(`**${teamName}** has been removed from bot access.\nThe bot will no longer auto-move or assign roles for this team.\nUse \`!add ${teamArg}\` to restore access.`)
          .setFooter({ text: "Scrim Grab Bot" })
          .setTimestamp()
      ]
    });
  }

  // ── !add ────────────────────────────────────────────────
  if (command === "!add") {
    if (!teamArg || !teamVCId) return message.reply({ embeds: [invalidUsageEmbed("!add <team>")] });

    if (!removedTeams.has(teamVCId)) {
      return message.reply({
        embeds: [
          new EmbedBuilder()
            .setColor(0xFF4C4C)
            .setTitle(`${teamName} — Already Active`)
            .setDescription(`**${teamName}** is already active in the bot.`)
            .setFooter({ text: "Scrim Grab Bot" })
            .setTimestamp()
        ]
      });
    }

    removedTeams.delete(teamVCId);
    console.log(`[ADDED] ${teamName} restored to bot by ${message.author.tag}.`);
    return message.reply({
      embeds: [
        new EmbedBuilder()
          .setColor(0x57F287)
          .setTitle(`${teamName} — Restored`)
          .setDescription(`**${teamName}** has been restored! The bot will now auto-move and assign roles for this team again.`)
          .setFooter({ text: "Scrim Grab Bot" })
          .setTimestamp()
      ]
    });
  }
});

// ─── VOICE STATE UPDATE ──────────────────────────────────────
client.on("voiceStateUpdate", async (oldState, newState) => {
  if (newState.guild.id !== GUILD_ID && oldState.guild.id !== GUILD_ID) return;

  const member = newState.member ?? oldState.member;
  if (!member || member.user.bot) return;

  const joinedVC = newState.channelId;
  const leftVC   = oldState.channelId;

  // ── User joined a GRAB channel ───────────────────────────
  if (joinedVC && GRAB_TO_TEAM_VC[joinedVC]) {
    const teamVCId = GRAB_TO_TEAM_VC[joinedVC];

    // Skip if team is removed
    if (removedTeams.has(teamVCId)) return;

    if (cooldowns.has(member.id)) {
      const timeLeft = COOLDOWN_MS - (Date.now() - cooldowns.get(member.id));
      if (timeLeft > 0) {
        const minutes = Math.floor(timeLeft / 1000 / 60);
        const seconds = Math.floor((timeLeft / 1000) % 60);

        try {
          const grabChannel = await client.channels.fetch(joinedVC);
          if (grabChannel && grabChannel.isVoiceBased()) {
            await grabChannel.send({
              content: `${member}`,
              embeds: [cooldownEmbed(member, minutes, seconds)]
            });
          }
        } catch (err) {
          console.error(`Failed to send cooldown message:`, err.message);
        }

        console.log(`[COOLDOWN] ${member.user.tag} — ${minutes}m ${seconds}s left.`);

        setTimeout(async () => {
          try {
            const guild       = await client.guilds.fetch(GUILD_ID);
            const freshMember = await guild.members.fetch(member.id);
            if (freshMember.voice.channelId === joinedVC) {
              await tryMoveToTeamVC(freshMember, joinedVC, teamVCId);
            } else {
              console.log(`[SKIPPED] ${freshMember.user.tag} left grab VC before cooldown expired.`);
            }
          } catch (err) {
            console.error(`Failed to auto-move after cooldown:`, err.message);
          }
        }, timeLeft);

        return;
      } else {
        cooldowns.delete(member.id);
      }
    }

    await tryMoveToTeamVC(member, joinedVC, teamVCId);
  }

  // ── User entered a TEAM VC ───────────────────────────────
  if (joinedVC && VC_ROLE_MAP[joinedVC]) {
    if (removedTeams.has(joinedVC)) return;
    const roleId = VC_ROLE_MAP[joinedVC];
    try {
      const role = await newState.guild.roles.fetch(roleId);
      if (!role) { console.error(`Role ${roleId} not found.`); return; }
      if (member.roles.cache.has(roleId)) return;
      await member.roles.add(role, "Moved into team VC");
      console.log(`[ROLE ADDED] ${member.user.tag} → "${role.name}".`);
    } catch (err) {
      console.error(`Failed to add role for ${member.user.tag}:`, err.message);
    }
  }

  // ── User left a TEAM VC ──────────────────────────────────
  if (leftVC && VC_ROLE_MAP[leftVC]) {
    if (removedTeams.has(leftVC)) return;
    const roleId = VC_ROLE_MAP[leftVC];
    try {
      const role = await oldState.guild.roles.fetch(roleId);
      if (!role) { console.error(`Role ${roleId} not found.`); return; }
      if (!member.roles.cache.has(roleId)) return;
      await member.roles.remove(role, "Left team VC");
      console.log(`[ROLE REMOVED] ${member.user.tag} → "${role.name}".`);
      cooldowns.set(member.id, Date.now());
      console.log(`[COOLDOWN STARTED] ${member.user.tag} — 5 min cooldown.`);
    } catch (err) {
      console.error(`Failed to remove role for ${member.user.tag}:`, err.message);
    }
  }
});

// ─── GLOBAL ERROR HANDLERS ───────────────────────────────────
process.on("unhandledRejection", (reason) => {
  console.error("Unhandled Rejection:", reason);
});

client.on("error", (err) => {
  console.error("Discord Client Error:", err.message);
});

// ─── LOGIN ───────────────────────────────────────────────────
const token = process.env.DISCORD_TOKEN;
