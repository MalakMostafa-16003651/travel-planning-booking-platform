import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { ClientSession, isValidObjectId, Model, Types } from 'mongoose';
import { UserRole } from '../common/enums/user-role.enum';
import { User } from '../users/schemas/user.schema';
import { BLOG_PAGE_SIZE } from './blog.rules';
import { BlogService, toAuthor, Viewer } from './blog.service';
import { CreateCommentDto, UpdateCommentDto } from './dto/comment.dto';
import { BlogPost } from './schemas/blog-post.schema';
import { Comment, CommentDocument } from './schemas/comment.schema';

@Injectable()
export class CommentsService {
  constructor(
    @InjectModel(Comment.name) private readonly comments: Model<Comment>,
    @InjectModel(BlogPost.name) private readonly posts: Model<BlogPost>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly blog: BlogService,
  ) {}

  /** BLG-05: only on a published post that the public can see. */
  async create(postId: string, dto: CreateCommentDto, viewer: Viewer) {
    const post = await this.blog.getPublicPost(postId);
    const comment = await this.comments.create({ postId: post._id, userId: new Types.ObjectId(viewer.userId), content: dto.content });
    const counted = await this.posts.updateOne({ _id: post._id }, { $inc: { commentsCount: 1 } }).exec();
    if (counted.matchedCount === 0) {
      // The post was deleted meanwhile: do not leave a comment without its post.
      await this.comments.deleteOne({ _id: comment._id }).exec();
      throw new NotFoundException('Post not found');
    }
    return this.toResponse(comment);
  }

  /**
   * BLG-05: oldest first, page size 10. Hidden comments (GEN-10) are shown only to their own
   * author and to admins. Needs a post the viewer may read.
   */
  async listForPost(postId: string, pageNumber: number, viewer?: Viewer) {
    const post = await this.blog.getReadablePost(postId, viewer);
    const filter: Record<string, unknown> = { postId: post._id };
    if (viewer?.role !== UserRole.ADMIN) {
      filter.$or = viewer ? [{ isHidden: false }, { userId: new Types.ObjectId(viewer.userId) }] : [{ isHidden: false }];
    }
    const [comments, total] = await Promise.all([
      this.comments.find(filter).sort({ createdAt: 1, _id: 1 }).skip((pageNumber - 1) * BLOG_PAGE_SIZE).limit(BLOG_PAGE_SIZE).exec(),
      this.comments.countDocuments(filter).exec(),
    ]);
    // One users query for the whole page.
    const users = await this.users.find({ _id: { $in: comments.map((comment) => comment.userId) } }, { name: 1, status: 1 }).exec();
    const authors = new Map(users.map((user) => [user._id.toString(), user]));
    const items = comments.map((comment) => this.shape(comment, toAuthor(authors.get(comment.userId.toString()))));
    return { items, page: pageNumber, pageSize: BLOG_PAGE_SIZE, total, totalPages: Math.ceil(total / BLOG_PAGE_SIZE) };
  }

  /** BLG-07 */
  async update(commentId: string, dto: UpdateCommentDto, viewer: Viewer) {
    const comment = await this.getOwnedComment(commentId, viewer);
    comment.content = dto.content;
    await comment.save();
    return this.toResponse(comment);
  }

  /** BLG-07 */
  async remove(commentId: string, viewer: Viewer): Promise<void> {
    await this.deleteComment(await this.getOwnedComment(commentId, viewer));
  }

  // GEN-10: for Person 2's moderation. No HTTP routes here.

  async setCommentHidden(commentId: string, hidden: boolean) {
    const comment = isValidObjectId(commentId) ? await this.comments.findByIdAndUpdate(commentId, { isHidden: hidden }, { returnDocument: 'after' }).exec() : null;
    if (!comment) throw new NotFoundException('Comment not found');
    return this.toResponse(comment);
  }

  async adminDeleteComment(commentId: string, session?: ClientSession): Promise<void> {
    const comment = isValidObjectId(commentId) ? await this.comments.findById(commentId, undefined, { session }).exec() : null;
    if (!comment) throw new NotFoundException('Comment not found');
    await this.deleteComment(comment, session);
  }

  /** For reports (GEN-09): true only for a visible comment on a post the public can see. */
  async commentExists(commentId: string): Promise<boolean> {
    if (!isValidObjectId(commentId)) return false;
    const comment = await this.comments.findById(commentId, { postId: 1, isHidden: 1 }).exec();
    if (!comment || comment.isHidden) return false;
    return this.blog.postExists(comment.postId.toString());
  }

  /**
   * For Arwa's /admin/reports (GEN-09/GEN-10): which post each comment belongs to, so a COMMENT report can
   * link to /blog/{postId}#comments. Read-only, one query. Hidden comments are included (admins still need
   * to preview them); deleted comments and invalid ids are simply missing from the map.
   */
  async postIdsForComments(commentIds: string[]): Promise<Map<string, string>> {
    const ids = [...new Set(commentIds.filter(id => isValidObjectId(id)))];
    if (ids.length === 0) return new Map();
    const found = await this.comments.find({ _id: { $in: ids.map(id => new Types.ObjectId(id)) } }, { postId: 1 }).lean().exec();
    return new Map(found.map(comment => [comment._id.toString(), comment.postId.toString()]));
  }

  private async getOwnedComment(commentId: string, viewer: Viewer): Promise<CommentDocument> {
    const comment = await this.comments.findById(commentId).exec();
    if (!comment) throw new NotFoundException('Comment not found');
    if (comment.userId.toString() !== viewer.userId) throw new ForbiddenException('You can only change your own comments');
    return comment;
  }

  private async deleteComment(comment: CommentDocument, session?: ClientSession): Promise<void> {
    const deleted = await this.comments.deleteOne({ _id: comment._id }, { session }).exec();
    if (deleted.deletedCount === 1) {
      // Unconditional, so every removed row cancels exactly the increment of its creation in any order.
      await this.posts.updateOne({ _id: comment.postId }, { $inc: { commentsCount: -1 } }, { session }).exec();
    }
  }

  private async toResponse(comment: CommentDocument) {
    return this.shape(comment, toAuthor(await this.users.findById(comment.userId, { name: 1, status: 1 }).exec()));
  }

  // ACC-12: the raw userId is not returned, so a deactivated author stays anonymous ("Deleted user").
  private shape(comment: CommentDocument, author: ReturnType<typeof toAuthor>) {
    return {
      commentId: comment._id.toString(),
      postId: comment.postId.toString(),
      content: comment.content,
      isHidden: comment.isHidden,
      createdAt: comment.createdAt,
      updatedAt: comment.updatedAt,
      author,
    };
  }
}
