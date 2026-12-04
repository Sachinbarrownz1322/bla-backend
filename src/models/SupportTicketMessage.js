import mongoose from 'mongoose';

const SupportTicketMessageSchema = new mongoose.Schema(
  {
    ticket: { type: mongoose.Schema.Types.ObjectId, ref: 'SupportTicket', required: true, index: true },
    sender: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    senderRole: { type: String, required: true },
    message: { type: String, required: true, trim: true },
    attachments: [
      {
        storageKey: { type: String, required: true },
        originalName: { type: String, required: true },
        mimeType: { type: String, required: true },
        size: { type: Number, required: true },
      },
    ],
    visibility: { type: String, enum: ['PUBLIC', 'INTERNAL'], default: 'PUBLIC', index: true },
  },
  { timestamps: true, collection: 'support_ticket_messages' }
);

SupportTicketMessageSchema.index({ ticket: 1, createdAt: 1 });

export const SupportTicketMessage =
  mongoose.models.SupportTicketMessage || mongoose.model('SupportTicketMessage', SupportTicketMessageSchema);
export default SupportTicketMessage;
