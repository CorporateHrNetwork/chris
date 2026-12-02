const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");

const prisma = require("../config/prisma");
const { configured: recoveryMailConfigured, sendRecoveryEmail } = require("../services/passwordRecoveryEmailService");

const {
  requireAuth,
} = require("../middleware/authMiddleware");

const router = express.Router();

/*
============================================================
LOGIN
============================================================
*/
router.post("/login", async (req, res) => {
  try {
    const {
      email,
      password,
      organizationSlug,
    } = req.body;

    if (
      !email?.trim() ||
      !password ||
      !organizationSlug?.trim()
    ) {
      return res.status(400).json({
        status: "error",
        message:
          "Email, password and organization are required.",
      });
    }

    const organization =
      await prisma.organization.findUnique({
        where: {
          slug: organizationSlug
            .trim()
            .toLowerCase(),
        },
      });

    if (!organization) {
      return res.status(401).json({
        status: "error",
        message:
          "Invalid login credentials.",
      });
    }

    if (
      organization.status !== "ACTIVE"
    ) {
      return res.status(403).json({
        status: "error",
        message:
          "This organization is currently unavailable.",
      });
    }

    const user =
      await prisma.user.findFirst({
        where: {
          organizationId:
            organization.id,

          email: email
            .trim()
            .toLowerCase(),

          isActive: true,
        },

        include: {
          userRoles: {
            include: {
              role: true,
            },
          },
        },
      });

    if (!user) {
      return res.status(401).json({
        status: "error",
        message:
          "Invalid login credentials.",
      });
    }

    const passwordMatches =
      await bcrypt.compare(
        password,
        user.passwordHash
      );

    if (!passwordMatches) {
      return res.status(401).json({
        status: "error",
        message:
          "Invalid login credentials.",
      });
    }

    const token = jwt.sign(
      {
        userId: user.id,
        organizationId:
          organization.id,
      },

      process.env.JWT_SECRET,

      {
        expiresIn:
          process.env.JWT_EXPIRES_IN ||
          "8h",
      }
    );

    return res.status(200).json({
      status: "success",
      message: "Login successful.",

      data: {
        token,

        user: {
          id: user.id,
          email: user.email,
          firstName:
            user.firstName,
          lastName:
            user.lastName,

          roles:
            user.userRoles.map(
              (userRole) =>
                userRole.role.name
            ),
        },

        organization: {
          id: organization.id,
          name:
            organization.name,
          slug:
            organization.slug,
          timezone:
            organization.timezone,
          currency:
            organization.currency,
        },
      },
    });
  } catch (error) {
    console.error(
      "Login error:",
      error
    );

    return res.status(500).json({
      status: "error",
      message:
        "Unable to complete login.",
    });
  }
});

/*
============================================================
FORGOT PASSWORD
============================================================
*/
router.post(
  "/forgot-password",
  async (req, res) => {
    try {
      const {
        email,
        organizationSlug,
      } = req.body;

      if (
        !email?.trim() ||
        !organizationSlug?.trim()
      ) {
        return res.status(400).json({
          status: "error",
          message:
            "Email and organization are required.",
        });
      }

      const organization =
        await prisma.organization.findUnique({
          where: {
            slug: organizationSlug
              .trim()
              .toLowerCase(),
          },
        });

      const genericResponse = {
        status: "success",

        message:
          "If an active CHRIS account exists for this email, password reset instructions have been prepared.",
      };

      if (
        !organization ||
        organization.status !==
          "ACTIVE"
      ) {
        return res
          .status(200)
          .json(genericResponse);
      }

      const user =
        await prisma.user.findFirst({
          where: {
            organizationId:
              organization.id,

            email: email
              .trim()
              .toLowerCase(),

            isActive: true,
          },
        });

      if (!user) {
        return res
          .status(200)
          .json(genericResponse);
      }

      // Never mint undeliverable tokens in production or reveal account existence.
      const productionMode = process.env.NODE_ENV === "production";
      if (productionMode && !recoveryMailConfigured()) {
        console.error("[recovery] Email delivery is not configured");
        return res.status(200).json(genericResponse);
      }

      const recentToken = await prisma.passwordResetToken.findFirst({
        where: { userId: user.id, usedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { createdAt: "desc" },
      });
      if (recentToken && Date.now() - new Date(recentToken.createdAt).getTime() < 60 * 1000) {
        return res.status(200).json(genericResponse);
      }

      const rawToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      const record = await prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash, expiresAt },
      });
      const responseBody = { ...genericResponse };
      if (!productionMode) {
        responseBody.data = { resetToken: rawToken, expiresAt };
      } else {
        try {
          const delivery = await sendRecoveryEmail({
            to: user.email, token: rawToken, organizationSlug: organization.slug,
          });
          if (!delivery.delivered) {
            await prisma.passwordResetToken.deleteMany({ where: { id: record.id } });
            console.error("[recovery] Provider rejected reset delivery:", delivery.reason);
          } else {
            await prisma.organizationAudit.create({
              data: {
                organizationId: organization.id,
                actorUserId: null,
                entityType: "User",
                entityId: user.id,
                action: "PASSWORD_RECOVERY_EMAIL_DISPATCHED",
                newValue: { delivery: "registered_email", validMinutes: 15 },
                reason: "Account recovery requested through registered email",
              },
            });
          }
        } catch (deliveryError) {
          await prisma.passwordResetToken.deleteMany({ where: { id: record.id } });
          console.error("[recovery] Reset delivery failed; no token or secrets logged");
        }
      }

      return res
        .status(200)
        .json(responseBody);
    } catch (error) {
      console.error(
        "Forgot password error:",
        error
      );

      return res.status(500).json({
        status: "error",
        message:
          "Unable to prepare password reset.",
      });
    }
  }
);

/*
============================================================
RESET PASSWORD
============================================================
*/
router.post(
  "/reset-password",
  async (req, res) => {
    try {
      const {
        token,
        newPassword,
        confirmPassword,
      } = req.body;

      if (
        !token ||
        !newPassword ||
        !confirmPassword
      ) {
        return res.status(400).json({
          status: "error",
          message:
            "Reset token and both password fields are required.",
        });
      }

      if (
        newPassword !==
        confirmPassword
      ) {
        return res.status(400).json({
          status: "error",
          message:
            "The new passwords do not match.",
        });
      }

      if (
        newPassword.length < 10
      ) {
        return res.status(400).json({
          status: "error",
          message:
            "Password must contain at least 10 characters.",
        });
      }

      const tokenHash =
        crypto
          .createHash("sha256")
          .update(token)
          .digest("hex");

      const resetRecord =
        await prisma.passwordResetToken.findUnique(
          {
            where: {
              tokenHash,
            },

            include: {
              user: true,
            },
          }
        );

      if (
        !resetRecord ||
        resetRecord.usedAt ||
        resetRecord.expiresAt <=
          new Date() ||
        !resetRecord.user.isActive
      ) {
        return res.status(400).json({
          status: "error",
          message:
            "This password reset link is invalid or has expired.",
        });
      }

      const passwordHash =
        await bcrypt.hash(
          newPassword,
          12
        );

      // Consume atomically before applying credentials. A concurrently used
      // or expired token cannot be successfully redeemed twice.
      const redeemed = await prisma.$transaction(async (tx) => {
        const consumed = await tx.passwordResetToken.updateMany({
          where: { id: resetRecord.id, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (consumed.count !== 1) return false;
        await tx.user.update({
          where: { id: resetRecord.userId },
          data: { passwordHash },
        });
        await tx.passwordResetToken.deleteMany({
          where: { userId: resetRecord.userId, id: { not: resetRecord.id }, usedAt: null },
        });
        await tx.organizationAudit.create({
          data: {
            organizationId: resetRecord.user.organizationId,
            actorUserId: null,
            entityType: "User",
            entityId: resetRecord.userId,
            action: "SELF_SERVICE_PASSWORD_RESET",
            newValue: { passwordChanged: true, via: "one_time_token" },
            reason: "Verified one-time account recovery token redeemed",
          },
        });
        return true;
      });
      if (!redeemed) {
        return res.status(400).json({
          status: "error", message: "This password reset link is invalid or has expired.",
        });
      }

      return res.status(200).json({
        status: "success",

        message:
          "Password reset successfully. You can now sign in with your new password.",
      });
    } catch (error) {
      console.error(
        "Reset password error:",
        error
      );

      return res.status(500).json({
        status: "error",
        message:
          "Unable to reset password.",
      });
    }
  }
);

/*
============================================================
CURRENT AUTHENTICATED USER
============================================================
*/
router.get(
  "/me",
  requireAuth,
  async (req, res) => {
    try {
      const user =
        await prisma.user.findFirst({
          where: {
            id: req.auth.userId,
            organizationId:
              req.auth.organizationId,
            isActive: true,
          },

          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
            isActive: true,
          },
        });

      if (!user) {
        return res.status(404).json({
          status: "error",
          message:
            "Authenticated user could not be found.",
        });
      }

      return res.status(200).json({
        status: "success",

        data: {
          userId: user.id,
          email: user.email,

          firstName:
            user.firstName,

          lastName:
            user.lastName,

          roles:
            req.auth.roles,

          permissions:
            req.auth.permissions || [],

          locationScope:
            req.auth.locationScope,

          activeLocationId:
            req.auth.activeLocationId || null,

          consolidatedOrganization:
            Boolean(req.auth.consolidatedOrganization),

          consolidatedHeadOffice:
            Boolean(req.auth.consolidatedHeadOffice),

          availableLocations:
            req.auth.availableLocations || [],

          organization: {
            id:
              req.auth.organization.id,

            name:
              req.auth.organization.name,

            legalName:
              req.auth.organization.legalName,

            logoUrl:
              req.auth.organization.logoUrl,

            slug:
              req.auth.organization.slug,

            timezone:
              req.auth.organization.timezone,

            currency:
              req.auth.organization.currency,
          },
        },
      });
    } catch (error) {
      console.error(
        "Current user error:",
        error
      );

      return res.status(500).json({
        status: "error",
        message:
          "Unable to load current user.",
      });
    }
  }
);

module.exports = router;
